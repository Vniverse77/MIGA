const key = 'miga.enter-sends';

export function cleanEnterSends(value: unknown, touch: boolean): boolean {
	return value === '1' || (value !== '0' && !touch);
}

export function loadEnterSends(): boolean {
	const touch = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;
	try {
		return cleanEnterSends(localStorage.getItem(key), touch);
	} catch {
		return !touch;
	}
}

export function saveEnterSends(on: boolean) {
	try {
		localStorage.setItem(key, on ? '1' : '0');
	} catch {
		// The preference still works for this session.
	}
}

type Key = Pick<KeyboardEvent, 'key' | 'isComposing' | 'keyCode' | 'shiftKey' | 'ctrlKey' | 'metaKey'>;

export function sendsOnEnter(e: Key, enabled: boolean): boolean {
	return e.key === 'Enter' && !e.isComposing && e.keyCode !== 229 && !e.shiftKey &&
		(enabled || e.ctrlKey || e.metaKey);
}
