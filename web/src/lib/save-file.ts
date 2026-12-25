// Chunked native save helper: avoids one giant base64 string across the WebView bridge for large photos and videos.

export const SAVE_CHUNK_BYTES = 512 * 1024;
export const SAVE_SINGLE_MAX = 512 * 1024;

export type SaveResult = 'saved' | 'cancelled';

/** Tracks in-flight native save requests by local id so a slow earlier save cannot settle a newer one. */
export function createSaveTracker() {
	let seq = 0;
	const pending = new Map<string, { resolve: (r: SaveResult) => void; reject: (e: Error) => void }>();
	return {
		begin(launch: (saveId: string) => void): Promise<SaveResult> {
			const saveId = `s${++seq}`;
			return new Promise<SaveResult>((resolve, reject) => {
				pending.set(saveId, { resolve, reject });
				try {
					launch(saveId);
				} catch (e) {
					pending.delete(saveId);
					reject(e instanceof Error ? e : new Error('save failed'));
				}
			});
		},
		answer(result: string, saveId?: string): void {
			let targetId = saveId;
			if (!targetId) {
				if (pending.size !== 1) return;
				targetId = pending.keys().next().value;
			}
			if (!targetId) return;
			const waiting = pending.get(targetId);
			if (!waiting) return;
			pending.delete(targetId);
			if (result === 'saved' || result === 'cancelled') waiting.resolve(result);
			else waiting.reject(new Error('save failed'));
		},
		get size(): number {
			return pending.size;
		}
	};
}

export type SaveBridge = {
	single(name: string, base64: string, mime: string): Promise<'saved' | 'cancelled'>;
	start?: () => string;
	chunk?: (id: string, base64: string) => boolean;
	commit?: (id: string, name: string, mime: string) => Promise<'saved' | 'cancelled'>;
	abort?: (id: string) => void;
};

export function bytesToBase64(data: Uint8Array): string {
	let binary = '';
	for (let i = 0; i < data.length; i += 0x8000) {
		binary += String.fromCharCode(...data.subarray(i, i + 0x8000));
	}
	return btoa(binary);
}

async function saveChunked(
	name: string,
	data: Uint8Array,
	mime: string,
	bridge: Required<Pick<SaveBridge, 'start' | 'chunk' | 'commit' | 'abort'>>
): Promise<'saved' | 'cancelled'> {
	const id = bridge.start();
	if (!id) throw new Error('save start failed');
	let committed = false;
	try {
		for (let offset = 0; offset < data.length; offset += SAVE_CHUNK_BYTES) {
			const slice = data.subarray(offset, Math.min(offset + SAVE_CHUNK_BYTES, data.length));
			if (!bridge.chunk(id, bytesToBase64(slice))) throw new Error('save chunk failed');
		}
		committed = true;
		return await bridge.commit(id, name, mime);
	} catch (e) {
		if (!committed) {
			try {
				bridge.abort(id);
			} catch {
				// best-effort cleanup
			}
		}
		throw e;
	}
}

/**
 * Saves `data` through the native bridge. Large files (> 512 KiB) go through the chunked app-cache temp file directly;
 * smaller files try single-shot base64 and fall back to chunks if that fails.
 */
export async function saveViaBridge(
	name: string,
	data: Uint8Array,
	mime: string,
	bridge: SaveBridge
): Promise<'saved' | 'cancelled'> {
	const canChunk = !!(bridge.start && bridge.chunk && bridge.commit && bridge.abort);
	if (canChunk && data.length > SAVE_SINGLE_MAX) {
		return saveChunked(name, data, mime, {
			start: bridge.start!,
			chunk: bridge.chunk!,
			commit: bridge.commit!,
			abort: bridge.abort!
		});
	}
	try {
		return await bridge.single(name, bytesToBase64(data), mime);
	} catch (e) {
		if (!canChunk) throw e;
		return saveChunked(name, data, mime, {
			start: bridge.start!,
			chunk: bridge.chunk!,
			commit: bridge.commit!,
			abort: bridge.abort!
		});
	}
}
