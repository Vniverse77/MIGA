import { assertEquals } from 'jsr:@std/assert';
import { MAX_TEXT, newIdentity } from './crypto.ts';

function makeStorage(): Storage {
	const map = new Map<string, string>();
	return {
		get length() {
			return map.size;
		},
		clear: () => map.clear(),
		getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
		key: (i: number) => [...map.keys()][i] ?? null,
		removeItem: (k: string) => {
			map.delete(k);
		},
		setItem: (k: string, v: string) => {
			map.set(k, String(v));
		}
	};
}

Deno.test('drafts.ts: cleanDrafts validates keys, reply, MAX_TEXT, empty entries and 50-chat limit', async () => {
	const { cleanDrafts, setDraft, deleteDraft, draftPreview, MAX_DRAFTS, DRAFTS_KEY } = await import('./drafts.ts');
	assertEquals(DRAFTS_KEY, 'miga.drafts');
	assertEquals(MAX_DRAFTS, 50);

	const addrA = 'a'.repeat(64);
	const gid1 = '0123456789abcdef0123456789abcdef';
	const reply = { id: 'msg1', from: addrA, text: 'original' };

	assertEquals(cleanDrafts(null), {});
	assertEquals(cleanDrafts([]), {});
	assertEquals(cleanDrafts('bad'), {});

	const cleaned = cleanDrafts({
		[addrA]: { text: 'x'.repeat(MAX_TEXT + 50), reply, at: 1000 },
		[gid1]: { text: 'hello group', reply: { bad: true }, at: 2000 },
		['b'.repeat(64)]: { text: '   ', at: 3000 },
		['c'.repeat(64)]: { text: '', reply, at: 4000 },
		'not-a-chat': { text: 'drop me', at: 5000 }
	});

	assertEquals(Object.keys(cleaned).sort(), [gid1, addrA, 'c'.repeat(64)].sort());
	assertEquals(cleaned[addrA].text.length, MAX_TEXT);
	assertEquals(cleaned[addrA].reply, reply);
	assertEquals(cleaned[gid1].text, 'hello group');
	assertEquals(cleaned[gid1].reply, undefined);
	assertEquals(cleaned['c'.repeat(64)].text, '');
	assertEquals(cleaned['c'.repeat(64)].reply, reply);

	// 50-chat limit keeps newest by `at`.
	const keys60 = Array.from({ length: 60 }, (_, i) => (i % 2 === 0 ? newIdentity().address : i.toString(16).padStart(32, '0')));
	const rawMany: Record<string, { text: string; at: number }> = {};
	for (let i = 0; i < 60; i++) {
		rawMany[keys60[i]] = { text: `msg ${i}`, at: 1000 + i };
	}
	const trimmed = cleanDrafts(rawMany);
	assertEquals(Object.keys(trimmed).length, 50);
	assertEquals(trimmed[keys60[0]], undefined);
	assertEquals(trimmed[keys60[9]], undefined);
	assertEquals(trimmed[keys60[10]]?.text, 'msg 10');
	assertEquals(trimmed[keys60[59]]?.text, 'msg 59');

	// setDraft / deleteDraft / draftPreview
	let map = setDraft({}, addrA, 'line 1\n  line 2  ', reply, 5000);
	assertEquals(draftPreview(map[addrA]), 'line 1 line 2');
	assertEquals(draftPreview({ text: '  ', reply, at: 5000 }), '');
	map = setDraft(map, addrA, '   ', null, 6000);
	assertEquals(map[addrA], undefined);
	map = setDraft(map, gid1, 'hi', null, 7000);
	map = deleteDraft(map, gid1);
	assertEquals(map[gid1], undefined);
});

Deno.test('drafts.ts: loadDrafts, saveDrafts and one-time migration from miga.session', async () => {
	const { loadDrafts, saveDrafts, migrateSessionDraft, DRAFTS_KEY } = await import('./drafts.ts');
	const storage = makeStorage();
	const addrA = 'a'.repeat(64);
	const gid1 = 'fedcba9876543210fedcba9876543210';

	// Legacy miga.session with draft migrates once and removes draft from miga.session
	storage.setItem('miga.session', JSON.stringify({ active: addrA, draft: 'old unsent' }));
	const migrated = migrateSessionDraft(loadDrafts(storage), storage);
	assertEquals(migrated[addrA]?.text, 'old unsent');
	assertEquals(loadDrafts(storage)[addrA]?.text, 'old unsent');
	assertEquals(JSON.parse(storage.getItem('miga.session')!), { active: addrA });

	// Existing draft in miga.drafts is never overwritten by a stale miga.session copy
	saveDrafts({ [gid1]: { text: 'newer', at: 9000 } }, storage);
	storage.setItem('miga.session', JSON.stringify({ active: gid1, draft: 'older' }));
	const kept = migrateSessionDraft(loadDrafts(storage), storage);
	assertEquals(kept[gid1]?.text, 'newer');
	assertEquals(JSON.parse(storage.getItem('miga.session')!), { active: gid1 });

	// Corrupt storage is handled safely
	storage.setItem(DRAFTS_KEY, '{not json');
	assertEquals(loadDrafts(storage), {});
});

Deno.test('chat-nav.ts and Messenger.svelte: single atomic switchChat, separate editText, no second copy in session', async () => {
	const { cleanSession } = await import('./chat-nav.ts');
	const addr = 'a'.repeat(64);
	const cleaned = cleanSession({ active: addr, draft: 'must not come back' }) as Record<string, unknown>;
	assertEquals(cleaned, { active: addr });
	assertEquals('draft' in cleaned, false, 'cleanSession must not carry a second copy of draft');

	const msgSrc = await Deno.readTextFile(new URL('./app/Messenger.svelte', import.meta.url));
	const activeWrites = msgSrc
		.split('\n')
		.map((line, i) => ({ line: line.trim(), n: i + 1 }))
		.filter(({ line }) => /\bactive\s*=\s*(?!=)/.test(line) && !line.startsWith('let active =') && !line.startsWith('//'));
	assertEquals(
		activeWrites.length,
		1,
		`expected exactly one place writing active (inside switchChat), found: ${activeWrites.map((w) => `L${w.n}: ${w.line}`).join('; ')}`
	);
	assertEquals(msgSrc.includes('function switchChat('), true, 'Messenger.svelte must define switchChat()');
	assertEquals(msgSrc.includes('miga-pause'), true, 'Messenger.svelte must flush drafts on miga-pause');
});
