export const ARTICLE_DATE = '2026-12-25';
export const ARTICLE_DATE_TR = '25 Aralık 2026';

export type ArticleId = 'miga-nedir' | 'numarasiz-mesajlasma';

export const articles: Record<
	ArticleId,
	{ path: string; title: string; h1: string; description: string; other: ArticleId; otherLabel: string; body: string }
> = {
	'miga-nedir': {
		path: '/tr/yazilar/miga-nedir/',
		title: 'MIGA nedir, neyi korur, neyi korumaz? | MIGA',
		h1: 'MIGA nedir, neyi korur, neyi korumaz?',
		description:
			'MIGA numara istemeyen, uçtan uca şifreli bir mesajlaşma uygulaması. Nasıl çalışır, sunucu neyi görür ve henüz neyi korumaz, açıkça anlattık.',
		other: 'numarasiz-mesajlasma',
		otherLabel: 'Telefon numarası olmadan mesajlaşma nasıl çalışır?',
		body: `MIGA, telefon numarası ve e-posta istemeyen, açık kaynaklı bir gizli mesajlaşma uygulaması. Mesajların cihazından çıkmadan önce şifrelenir, bu yüzden aradaki sunucu ne yazdığını okuyamaz. Android'de, Linux'ta ve tarayıcıda çalışır. Şu an test aşamasında.

## Hesap yerine anahtar

MIGA'yı ilk açtığında cihazında gizli bir anahtar üretilir. Adresin bu anahtardan gelir ve 64 karakterlik bir dizidir. Sana yazmak isteyen kişinin bu adresi bilmesi gerekir. MIGA telefon rehberini istemez.

Bunun bir bedeli var. Anahtarını kaybedersen ve yedeğin yoksa adresini kimse geri getiremez. O yüzden ilk iş, parolayla korunan yedek dosyasını oluşturmak.

## Mesajların nasıl korunur

- **Uçtan uca şifreleme:** Mesajlar, fotoğraflar, GIF'ler ve videolar cihazında şifrelenir.
- **Güvenlik numarası:** 60 haneli bir sayıyı karşılaştırarak doğru kişiyle konuştuğunu doğrularsın.
- **Açık kaynak:** Uygulamanın ve sunucunun kodu AGPL-3.0 lisansıyla açık. İsteyen okuyabilir, kendi sunucusunu kurabilir.

## Sunucu neyi görür

Sunucu bağlıyken IP adresini, hangi adresin hangi adrese ne zaman yazdığını ve mesajın yaklaşık boyutunu görür. Yani MIGA gizlidir ama anonim değildir.

Teslim edilen mesaj sunucudan silinir, edilemeyen en çok 30 gün bekler. Şifreli fotoğraf ve video dosyaları da en çok 30 gün kalır. Silinen bir mesaj, şifreli hâliyle günlük yedeklerde 7 gün daha bulunabilir.

## Neyi henüz korumaz

- **Bağımsız denetim yok:** Kodu dışarıdan bir güvenlik ekibi incelemedi.
- **Çalınan anahtar geçmişi de açar:** Biri şifreli mesajlarını önceden kaydettiyse ve anahtarını ele geçirirse onları okuyabilir.
- **Cihazın kilidi önemli:** Anahtar cihazda ayrıca şifrelenmez. Açık cihazına ulaşan biri sohbetlerine de ulaşabilir.
- **Videolardaki ek bilgiler kalır:** Fotoğraflardaki konum bilgisi silinir, videolardaki silinmez.

Can güvenliğin gizliliğe bağlıysa şimdilik MIGA'ya güvenme.

## Denemek istersen

Tarayıcıda hemen açabilir, Android ya da Linux sürümünü indirme sayfasından kurabilirsin. MIGA 18 yaş ve üstü içindir. İlk açılıştan sonra yedeğini almayı unutma.
`
	},
	'numarasiz-mesajlasma': {
		path: '/tr/yazilar/numarasiz-mesajlasma/',
		title: 'Telefon numarası olmadan mesajlaşma nasıl çalışır? | MIGA',
		h1: 'Telefon numarası olmadan mesajlaşma nasıl çalışır?',
		description:
			'Numarasız mesajlaşma uygulamasında seni numaran değil bir anahtar tanıtır. Ne kazanırsın, neyi üstlenirsin ve seçerken ne sormalısın?',
		other: 'miga-nedir',
		otherLabel: 'MIGA nedir, neyi korur, neyi korumaz?',
		body: `Numarasız bir mesajlaşma uygulamasında seni telefon numaran değil, cihazında üretilen bir anahtar tanıtır. Numaranı kimseyle paylaşmadan yazışırsın, ama yedeğinden de sen sorumlu olursun.

## Uygulamalar numaranı neden ister

Numara üç işe yarar: rehberindeki kişileri bulmak, sahte hesapları azaltmak ve hesabını geri almak. Karşılığında hesabın, birçok ülkede kimliğine bağlı olan bir numaraya bağlanır. Sana yazan kişi de numaranı görebilir.

## Numara yoksa seni nasıl bulurlar

MIGA'da adresin, cihazında üretilen anahtardan gelen uzun bir dizidir. Bu adresi, QR kodunu ya da davet bağlantını kime verirsen o sana yazabilir. İlk kez yazan biri doğrudan sohbetlerine girmez, İstekler bölümünde onayını bekler.

## Ne kazanırsın, neyi üstlenirsin

- **Kazancın:** Numaran ve rehberin paylaşılmaz. Kimse seni numarandan arayıp bulamaz.
- **Sorumluluğun:** "Şifremi unuttum" düğmesi yoktur. Cihazını kaybedersen hesabını yalnızca kendi yedeğinle geri alırsın.
- **Değişmeyen:** Numara vermemek anonim olmak değildir. Sunucu yine IP adresini görebilir.

## Uygulama seçerken beş soru

| Soru | MIGA'nın cevabı |
| --- | --- |
| Mesajlar uçtan uca şifreli mi? | Evet |
| Kodu açık mı? | Evet, uygulama da sunucu da |
| Sunucu neyi görüyor? | IP adresini, kimin kime ne zaman yazdığını; içeriği değil |
| Bağımsız denetimden geçti mi? | Henüz hayır |
| Telefonumu kaybedersem ne olur? | Yedeğinle geri dönersin, yedek yoksa adres kaybolur |

Hangi uygulamayı seçersen seç, bu beş cevabı açıkça bulamıyorsan sormaya değer.
`
	}
};
