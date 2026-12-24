// Low-data mode: photos and videos wait for a tap, and photos go out small. A setting of this device only.
import { loadLowData, saveLowData } from './storage';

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
