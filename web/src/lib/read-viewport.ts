/** Hold the opening position through late image loads and keyboard resizes, until
 * the reader scrolls or jumps. One observer for the whole viewport. */
export function holdOpening(el: HTMLElement, valid: () => boolean, update: () => void) {
	let top = el.scrollTop;
	let stopped = false;
	const snap = () => {
		if (stopped || !valid()) return;
		const line = el.querySelector('[data-unread-line]');
		const offset = line ? line.getBoundingClientRect().top - el.getBoundingClientRect().top : 0;
		el.scrollTop = line ? Math.max(0, el.scrollTop + offset - 36) : el.scrollHeight;
		top = el.scrollTop;
		update();
	};
	const observer = new ResizeObserver(snap);
	const stop = () => {
		stopped = true;
		observer.disconnect();
		el.removeEventListener('load', snap, true);
		el.removeEventListener('wheel', stop);
		el.removeEventListener('touchmove', stop);
		el.removeEventListener('scroll', moved);
	};
	const moved = () => {
		if (Math.abs(el.scrollTop - top) > 2) stop();
	};
	el.addEventListener('load', snap, true);
	el.addEventListener('wheel', stop, { passive: true });
	el.addEventListener('touchmove', stop, { passive: true });
	el.addEventListener('scroll', moved);
	observer.observe(el);
	snap();
	return stop;
}
