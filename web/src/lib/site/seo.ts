import type { Lang } from '../i18n.svelte';

/** Public site origin. Canonical and share URLs must be absolute. */
export const SITE = 'https://miga.vniverse77.com';

export const OG_SIZE = { width: 1200, height: 630 } as const;

export const landingSeo: Record<
	Lang,
	{ title: string; description: string; path: string; locale: string; image: string; imageAlt: string }
> = {
	en: {
		title: 'Private messaging app without a phone number | MIGA',
		description:
			'MIGA is an open-source, end-to-end encrypted messenger that needs no phone number or e-mail. For Android, Linux and the browser. In testing.',
		path: '/',
		locale: 'en_US',
		image: '/og/en.png',
		imageAlt: 'MIGA: private messaging without a phone number'
	},
	tr: {
		title: 'Numarasız, gizli mesajlaşma uygulaması | MIGA',
		description:
			'MIGA, telefon numarası ve e-posta istemeyen, uçtan uca şifreli, açık kaynaklı mesajlaşma uygulaması. Android, Linux ve tarayıcıda. Test aşamasında.',
		path: '/tr/',
		locale: 'tr_TR',
		image: '/og/tr.png',
		imageAlt: 'MIGA: numarasız, gizli mesajlaşma uygulaması'
	},
	tk: {
		title: 'Telefon belgisiz gizlin habarlaşyk programmasy | MIGA',
		description:
			'MIGA telefon belgisini we e-poçtany soramaýan, ahyryna çenli şifrlenen, açyk çeşmeli habarlaşyk programmasy. Android, Linux we brauzer üçin. Synag tapgyrynda.',
		path: '/tk/',
		locale: 'tk_TM',
		image: '/og/tk.png',
		imageAlt: 'MIGA: telefon belgisiz gizlin habarlaşyk'
	}
};

export const downloadSeo = {
	title: 'Download MIGA · MIGA',
	description: 'Download MIGA for Android, Linux and the web. Windows coming soon.',
	path: '/download/',
	locale: 'en_US',
	image: '/og/en.png',
	imageAlt: 'MIGA: private messaging without a phone number'
};

export function abs(path: string): string {
	return `${SITE}${path}`;
}
