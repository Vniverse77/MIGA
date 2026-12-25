// A list that shows its end keeps showing it when its box changes size: the
// composer grows by a line, the keyboard opens. Neither sends a scroll event,
// and without this the reader counts as scrolled up and new messages stay below.

const atEnd = (el: HTMLElement, height: number): boolean => el.scrollHeight - el.scrollTop - height <= 2;

/** Runs a change of the layout around the list, and leaves the list where the
 *  reader had it: at the end, or at the same place. */
export function holdEnd(list: HTMLElement | null, change: () => void): void {
	if (!list) return change();
	const end = atEnd(list, list.clientHeight);
	const top = list.scrollTop;
	change();
	list.scrollTop = end ? list.scrollHeight : top;
}

/** Action for the list itself, for size changes nobody here started. */
export function keepEnd(el: HTMLElement): { destroy(): void } {
	let height = el.clientHeight;
	const watch = new ResizeObserver(() => {
		const end = atEnd(el, height); // as it was before this change
		height = el.clientHeight;
		if (end) el.scrollTop = el.scrollHeight;
	});
	watch.observe(el);
	return { destroy: () => watch.disconnect() };
}
