// Data usage, settings of this device only. Low-data mode: photos and videos wait for a tap, and photos go out small.
// Without it, "automatic download" says per kind of connection what loads by itself.
import { DEFAULT_LEVELS, loadsAlone, netOf, type Level, type Net } from './autoload';
import { loadAutoLevels, loadLowData, saveAutoLevels, saveLowData } from './storage';

let on = $state(loadLowData());

export const lowData = {
	get on(): boolean {
		return on;
	},
	set(value: boolean): void {
		on = value;
		saveLowData(value);
	}
};

type Connection = EventTarget & { type?: string };
const connection = typeof navigator === 'undefined' ? undefined : (navigator as { connection?: Connection }).connection;
let net = $state<Net>(netOf(connection?.type));
connection?.addEventListener?.('change', () => {
	// Offline says nothing about the next connection.
	if (connection.type !== 'none') net = netOf(connection.type);
});
let levels = $state<Record<Net, Level>>({ ...DEFAULT_LEVELS, ...loadAutoLevels() });

export const autoLoad = {
	/** The rows of the settings page. */
	get nets(): Net[] {
		return net === 'any' ? ['any'] : ['mobile', 'wifi'];
	},
	level: (n: Net): Level => levels[n],
	set(n: Net, level: Level): void {
		levels[n] = level;
		saveAutoLevels($state.snapshot(levels));
	},
	allows: (att: { mime: string; size: number }): boolean => loadsAlone(att, on ? 'saver' : levels[net])
};

let returns = $state(0);
/** Counts how often the relay connection came back: downloads that were cut off go on then. */
export const backOnline = {
	get count(): number {
		return returns;
	},
	now(): void {
		returns++;
	}
};
