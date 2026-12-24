// Web Worker for media.ts: compresses and encrypts without blocking the interface. One job at a time.
import { encodePhoto, PHOTO, seal, type Prepared, type Quality } from './encode';

export type Job = { id: number } & ({ photo: Blob; quality: Quality } | { file: Prepared });
/** `out` is missing when this worker cannot do it; the page then tries itself. */
export type Done = { id: number; out?: Prepared };

let line: Promise<void> = Promise.resolve();

async function run(job: Job): Promise<Prepared | null> {
	if ('file' in job) return job.file;
	const bmp = await createImageBitmap(job.photo);
	try {
		return await encodePhoto(bmp, PHOTO[job.quality].steps, PHOTO[job.quality].fits);
	} finally {
		bmp.close();
	}
}

self.onmessage = (e: MessageEvent<Job>) => {
	line = line.then(async () => {
		const answer = (done: Done, move: Transferable[] = []) => (self as unknown as Worker).postMessage(done, move);
		try {
			const out = await run(e.data);
			if (!out) return answer({ id: e.data.id });
			out.sealed = seal(out);
			answer({ id: e.data.id, out }, [out.bytes.buffer, out.sealed.cipher.buffer] as ArrayBuffer[]);
		} catch {
			answer({ id: e.data.id });
		}
	});
};
