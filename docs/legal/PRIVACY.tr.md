<!--
Hukuki tavsiye değildir. 2026-12-09 tarihinde aktarıcı koduna (relay/) ve belgelere göre kontrol edildi. Henüz bir avukat
incelemedi; aşağıda "pending legal review" işaretli maddeler açıktır.
İngilizce sürüm: PRIVACY.md. KVKK aydınlatma metni: KVKK.tr.md. /privacy sayfasında gösterilir; bu yorum görünmez.
-->
# MIGA Gizlilik Politikası

Son güncelleme: 2026-12-22

> **Kısaca**
> Hesap yok, telefon numarası yok, e-posta yok, reklam yok, analitik yok ve verilerin satılmaz. Aktarıcı (relay)
> mesajlarını okuyamaz. Ancak bağlıyken IP adresini görür (yalnızca bellekte, aktarıcı tarafından hiçbir kayda yazılmaz) ve hangi adresin
> hangi adrese, ne zaman ve ne büyüklükte mesaj gönderdiğini öğrenir. MIGA gizlidir ama anonim değildir.

## 1. MIGA'yı kim işletiyor (veri sorumlusu)

miga.vniverse77.com adresindeki aktarıcı sunucusu ve web uygulaması, Vniverse77 takma adıyla yayın yapan bireysel
bir geliştirici tarafından işletilir. Bu kişi hizmetin veri sorumlusudur.

- Veri sorumlusu: Vniverse77
- Adres: Yetkili makamlara ve ilgili kişilere, doğrulanmış başvuru üzerine support@vniverse77.com aracılığıyla bildirilir
- Gizlilik başvuruları için iletişim: support@vniverse77.com
- Gerekiyorsa AB veya Türkiye temsilcisi: Atanmadı

MIGA özgür yazılımdır (AGPL-3.0-or-later). Herkes kendi aktarıcısını çalıştırabilir; bu politika yalnızca yukarıda
adı geçen kişinin işlettiği aktarıcıyı ve web uygulamasını kapsar. KVKK madde 10 aydınlatma metni
[KVKK sayfasındadır](/kvkk).

## 2. MIGA'nın toplamadıkları

- Telefon numarası, e-posta adresi, ad veya hesap yok. Kayıt olmazsın.
- Tek istisna, yalnızca bize kendin yazarsan: Android testçisi olmak için support@vniverse77.com adresine e-posta
  gönderirsen, e-posta adresini yalnızca seni Google Play Console'da kapalı teste eklemek için kullanırız (Google onu
  testçi adresi olarak görür) ve test bitince listemizden sileriz. Uygulama ve web sitesi bunu hiç istemez. Bildirim için de aynısı geçerlidir: e-posta uygulamandan gider, bu yüzden e-posta adresini görürüz (bölüm 3).
- Analitik, reklam veya takip çerezi yok. Üçüncü tarafa tek istek isteğe bağlı bağlantı önizlemesidir (bölüm 5):
  Android ve masaüstü uygulamalarında mesaj kutusuna bir bağlantı yazdığında veya yapıştırdığında (Gönder'e basmadan önce) cihazın o web sayfasını ve resmini kendisi yükleyebilir. Varsayılan
  olarak açıktır; Ayarlar, Gizlilik'ten kapatılır. Web uygulaması bunu hiç yapmaz.
- Mesaj içeriği, kişi listesi ve profil adı yok: bunlar yalnızca cihazlarında, aralarında ise şifreli olarak bulunur.
  Aktarıcıda bunları açabilecek anahtar yoktur. Tek istisna, bir bildirim için kendin seçtiğin yazılardır (bölüm 3).

Kimliğin, cihazında üretilen bir anahtar çiftidir. "Adresin" açık anahtardır. Gizli anahtarı kaybedersen kimse,
biz dahil, hesabını kurtaramaz.

## 3. Ne saklanır, nerede ve ne kadar süre

| Veri | Neden | Nerede | Ne kadar |
|---|---|---|---|
| Alıcı adresi, gönderen adresi, mesaj kimliği, gönderim zamanı ve şifreli mesaj | Çevrimdışı alıcıya mesajı ulaştırmak | İstanbul'daki aktarıcı veritabanı (disk) | Alıcı aldığını onaylayana, sen mesaj hâlâ kuyruktayken onu geri alana ("Herkesten sil") ya da 30 güne kadar, hangisi önce olursa. Alıcı başına en fazla 1000 mesaj ve 8 MiB bekler |
| Şifreli ek dosyası (en fazla yaklaşık 25 MiB), rastgele bir kimlikle, boyutu, oluşturma ve bitiş zamanı, silme anahtarının özeti. Aktarıcı dosyayı kimin yüklediğini veya indirdiğini kaydetmez | Alıcının dosyayı indirmesi | Aktarıcı diski (dosya) ve veritabanı (kayıt) | En fazla 30 gün veya silinene kadar |
| Yalnızca Android uygulaması: bildirim kaydı. MIGA adresin, telefonunda üretilen rastgele bir anahtarın geri çevrilemeyen özeti ve son kullanıldığı zaman | Uygulama kapalıyken telefonuna bekleyen bir mesaj olduğunu haber vermek. Telefon bu kayıtla yalnızca kimin ne zaman yazdığını öğrenebilir; mesaj alamaz, gönderemez, silemez. Bunun için Google'ın bildirim hizmetini kullanmayız | İstanbul'daki aktarıcı veritabanı | Uygulamada cihazı temizleyene kadar ya da son kullanımdan 90 gün sonrasına kadar. Adres başına en fazla 16 |
| Bekleyen her mesajda tek bir işaret: bildirim gerektirip gerektirmediği | Okundu bilgisi gibi arka plan trafiğinin telefonunu uyandırmaması | İstanbul'daki aktarıcı veritabanı | Mesajın kendisi kadar |
| Günlük veritabanı yedekleri (o günkü bekleyen mesajları, ek kayıtlarını ve bildirim kayıtlarını içerir, ek dosyalarını içermez) | Arıza sonrası kurtarma | Sunucu diski | Son 7 yedek tutulur; silinen bir mesaj yedekte 7 gün daha kalabilir |
| Aktarıcının teknik hata mesajları | Arızaları gidermek | Sunucu günlüğü (sistem günlüğü, 14 gün / 200 MB ile sınırlı; PM2 günlük dosyaları, 7 günlük döndürme) | Mesaj içeriği ve istemci IP adresi içermez; yalnızca başlatma ve hata satırları |
| "Bildir" ile gönderdiğin bildirimler: bildirilen adres, neden, tarih, bildirimin sohbetten, gruptan veya istekten geldiği, isteğe bağlı notun ve seçtiğin en çok 10 yazılı mesaj. Bildirimi kendi e-posta uygulaman gönderir, bu yüzden **e-posta adresini de görürüz**. Sen eklemedikçe MIGA adresin yer almaz | Kötüye kullanımı incelemek ve yasal yükümlülükleri yerine getirmek | İşleticinin posta kutusu, support@vniverse77.com. Bildirim normal bir e-postadır, MIGA onu uçtan uca şifrelemez; yoldaki e-posta sağlayıcıları işleyebilir | Bildirim sonuçlanana kadar, en çok 3 ay; daha uzun süre yalnızca kanun gerektirirse |

Silinen kayıtlar veritabanından çıkarılır, ancak baytları üzerine yazılana kadar boş veritabanı sayfalarında
kalabilir. Sunucuda sana ait başka hiçbir şey saklanmaz: kullanıcı tablosu ve oturum yoktur; yukarıdaki bildirim kayıtları dışında cihaz listesi de yoktur.

## 4. Yalnızca bellekte işlenenler

| Veri | Neden | Ne kadar |
|---|---|---|
| Bağlıyken IP adresin (Cloudflare'in eklediği başlıktan alınır) | Bağlantıyı yürütmek ve kötüye kullanımı sınırlamak: IP başına bağlantı ve mesaj hız sınırları | Yalnızca aktarıcı sürecinin belleğinde sayaç olarak, bağlantı sürdüğü sürece ve sonrasında hız sınırı penceresi boyunca (saniyeler ile dakikalar; "yeni alıcıya ilk mesaj" sınırı için yaklaşık bir saate kadar) tutulur, sonra kendiliğinden düşer. Bağlıyken süreç bellekte IP adresini adresinle ilişkilendirebilir. Diske yazılmaz, aktarıcı yazılımı tarafından kaydedilmez, veritabanında ve yedeklerde yoktur |
| Şu anda hangi adreslerin bağlı olduğu (çevrimiçi durumu) | Mesajları canlı iletmek ve sınırları uygulamak | Yalnızca bellekte, bağlıyken | Bağlantı kesilince silinir |
| Kısa "yazıyor" sinyalleri | Yazmakta olduğunu göstermek | Canlı iletilir, saklanmaz |

Aktarıcı yazılımının erişim kaydı (access log) yoktur. Cloudflare ile aktarıcı arasında sunucudaki Cloudflare Tunnel
programından başka bir web sunucusu veya vekil sunucu yoktur. Tünel programının ve Cloudflare'in ne kaydettiği onlara bağlıdır
(bölüm 6); bunu biz denetlemeyiz ve doğrulayamayız.

## 5. Anonim OLMAYAN şeyler

MIGA'nın verdiğinden fazla gizlilik varsaymayın:

- **IP adresin görünür:** MIGA'yı kullanırken Cloudflare görür, aktarıcı ise bellekte görür (bölüm 4). İnternet
  sağlayıcın ve ağın da miga.vniverse77.com'a bağlandığını görebilir. Bu önemliyse VPN veya Tor kullan; MIGA bunu
  gizlemez.
- **Üst veriyi (metadata) aktarıcı görür:** hangi adres hangi adrese, ne zaman ve ne büyüklükte şifreli veri gönderdi.
  Metni, paylaşmayı seçtiğin adı ve bir adresin arkasındaki kişiyi göremez.
- **Adresler sabit tanımlayıcıdır.** Adresini bilen herkes sana mesaj gönderebilir. İstenmeyen gönderenler için
  uygulamadaki "engelle" seçeneğini, kötüye kullanımı işleticiye bildirmek için sohbet menüsündeki "bildir" seçeneğini kullan.
- **Bağlantı önizlemeleri (Android ve masaüstü uygulamaları):** ayar açıksa ve mesaj kutusuna bir https bağlantısı yazarsan veya yapıştırırsan cihazın o web
  sayfasını (ve başka bir sitede olabilen resmini) kısa bir duraksamadan sonra, Gönder'e basmadan bile doğrudan yükler; bu siteler IP adresini görür. Biz görmeyiz, aktarıcımızdan geçmez. Önizleme sonra şifreli mesajın
  içinde gider. Ayarlar, Gizlilik'ten kapat.
- Kilidi açık cihazını ya da gizli anahtarını ele geçiren kişi sohbetlerini okuyabilir.
- Metin şifreli olsa da mesaj boyutu ve zamanlaması örüntüler ele verebilir.

## 6. Cloudflare ve barındırma sağlayıcısı

MIGA trafiği, İstanbul'daki aktarıcı sunucuya ulaşmadan önce Cloudflare'den (içerik dağıtım ve güvenlik hizmeti)
geçer. Cloudflare bizim adımıza hizmet sağlayıcı (veri işleyen) olarak çalışır: TLS bağlantısını sonlandırır, bu
yüzden IP adresini, bağlantı zamanlarını ve trafik boyutunu görebilir; kendi kayıt ve saklama kurallarını kendi
politikasına göre uygular (https://www.cloudflare.com/privacypolicy/). Bunları biz denetleyemeyiz. Sunucu barındırıcısı
da teknik kayıt tutabilir; hiçbir şey tutmadıklarını vaat edemeyiz. Hiçbiri mesaj içeriğini okuyamaz, çünkü içerik
gönderilmeden önce cihazında şifrelenir.

## 7. Cihazındaki veriler

Anahtarın, kişilerin, sohbetlerin, resimlerin ve ayarların cihazında (tarayıcı depolaması veya uygulama veri klasörü)
durur ve yüklenmez. Tarayıcı verisini temizlemek, uygulamayı kaldırmak veya "Bu cihazı temizle" seçeneği bunları siler ve
geri alınamaz. "Bu cihazı temizle" anahtarını, kişilerini, sohbetlerini, profilini, gönderilmemiş taslaklarını ve ayarlarını siler; yalnızca birkaç görünüm tercihini bırakır: dil, tema, vurgu rengi, yazı boyutu ve yakınlaştırma (veri silme sayfasına bak). Başka bir cihazı bağlamak, aynı 30 günlük üst sınırla aktarıcı üzerinden şifreli bir paket gönderir. Adım adım anlatım [veri silme sayfasındadır](/data-deletion).

**Mikrofon:** uygulama mikrofonu yalnızca sen izin verdikten sonra ve sesli mesaj kaydederken kullanır. Kayıt, fotoğraflar gibi, gönderilmeden önce cihazında şifrelenir.

**Kamera:** uygulama kamerayı yalnızca sen izin verdikten sonra ve QR kod tarayıcısı açıkken kullanır. Görüntü cihazında okunur, kaydedilmez ve gönderilmez.

**Uygulama kilidi:** açarsan parmak izini veya yüzünü MIGA değil, telefonun kontrol eder. MIGA yalnızca kontrolün başarılı olup olmadığını öğrenir, parmak izi veya yüz verisi almaz. Kilidin ayarları bu cihazda kalır, yedeğe girmez. Kilit ekranı gizler, cihazda saklanan anahtarları şifrelemez.

**Yedek dosyası:** Parola belirlersen MIGA gizli anahtarını şifreli bir dosyaya kaydeder. Yedekleme tercihlerine göre dosyada kişilerin, profilin ve profil fotoğrafın, grupların, bireysel ve grup sohbetlerindeki yazışmaların, engelleme ve sessize alma listelerin, sabitlediğin sohbetler ve mesajlar ile ayarların da yer alabilir. Mesaj ekleri yedeklenmez. Android 10 ve üzerinde Documents/MIGA klasöründe, diğerlerinde senin seçtiğin yerdedir. Onu yalnızca parolan açar, dosya bize hiç gelmez. Cihazı temizlesen veya uygulamayı kaldırsan da dosya orada kalır; istemiyorsan kendin sil.

## 8. İşleme amacı ve hukuki sebep

Yukarıdaki asgari veriyi, göndermek istediğin mesajları iletmek ve hizmeti erişilebilir ve kötüye kullanımdan uzak
tutmak için işleriz. Hukuki sebepler: kullandığın hizmetin ifası ve hizmetin güvenliği ile istikrarlı çalışmasındaki
meşru menfaatimiz (KVKK m. 5/2-c ve 5/2-f; GDPR m. 6/1-b ve 6/1-f).
<!-- pending legal review --> Veri satmayız, kullanıcıları profillemeyiz, reklam için
kullanmayız. Kanun ileride trafik kaydı tutmamızı gerektirirse, kayıt başlamadan önce bu politika değiştirilir.

## 9. Paylaşım ve aktarım

Burada sayılanlar dışında kimseye veri vermeyiz: teknik hizmet sağlayıcı olarak Cloudflare ve sunucu barındırıcısı;
ve kanunun gerektirdiği hâllerde yetkili makamlar (bölüm 11). Aktarıcı İstanbul'dadır; Cloudflare dünya çapında
çalışır, bu nedenle yoldaki veri, IP adresin dahil, başka ülkelerde işlenebilir. Türk hukukunda bu yurt dışına aktarımdır
(KVKK m. 9); [KVKK sayfasına](/kvkk) bak. Mesajlar cihazından çıkmadan önce şifrelenir.

## 10. Haklarınız

GDPR veya KVKK (6698 sayılı Kanun) uygulanıyorsa; hakkında veri işlenip işlenmediğini sorabilir, erişim, düzeltme veya
silme isteyebilir, işlemeye itiraz edebilir, rızanı geri çekebilir ve veri koruma otoritene (Türkiye'de Kişisel
Verileri Koruma Kurumu, https://www.kvkk.gov.tr) şikâyet edebilirsin. Hesap olmadığı için veriyi ancak adresini
bildirirsen bulabiliriz. O zaman, kendi takdirimizle ve garanti vermeden, sunucuda elle o adrese bekleyen mesaj olup olmadığına bakıp kaldırabiliriz. Bir adres gizli olmadığı ve kim olduğunu doğrulayamadığımız için reddedebilir veya adresin sana ait olduğunu göstermeni isteyebiliriz. Mesaj içeriğini
veremeyiz, çünkü okuyamıyoruz. Bölüm 1'deki iletişime yaz. Ücretsizdir ve 30 gün içinde yanıtlarız (KVKK m. 13). Adresin için tuttuğumuz verinin sana verilmesini, düzeltilmesini veya silinmesini de isteyebilirsin.

## 11. Makam talepleri

Bir makam (mahkeme, savcılık, düzenleyici kurum veya yabancı makam) yasal talep gönderirse, bu talep bölüm 1'deki iletişime yazılı olmalıdır. Talebin geçerli olduğunu ve gönderenin yetkisini kontrol eder, yalnızca kanunun gerektirdiği kadarını ve yalnızca elimizde olanı yanıtlarız. Kanun yasaklıyorsa ilgili kişiye haber vermeyiz, yasaklamıyorsa verebiliriz. Henüz şeffaflık raporu yayımlamıyoruz. Elimizde en fazla bulunabilecekler: son 30 günde bekleyen mesajların (ve son 7 günlük yedeğin) gönderen ve alıcı adresleri, zamanları ve şifreli metni; bir adresin Android bildirim kaydı; ek dosyası boyutları ve bitiş zamanları; ve bize yazdıkların; bildirimler ve onlar için seçtiğin mesajlar dahil. Bulunmayan ve verilemeyenler: mesaj düz metni,
kişi listeleri, profil adları, bir adresin arkasındaki kimlik veya aktarıcıdan geçmiş IP adresleri (kaydedilmez).
Cloudflare ve barındırıcı kendi verilerinden kendileri sorumludur. Arka kapı eklemeyiz, şifrelemeyi zayıflatmayız. Uçtan uca şifreleme nedeniyle hiçbir şeyin şifresini çözemeyiz; geçerli bir emir bile mesaj içeriğini vermemizi sağlayamaz.

## 12. Çocuklar

MIGA 18 yaş ve üzeri içindir ve çocuklara yönelik değildir. Daha gençsen kullanma. Bir çocuğun kullandığını düşünüyorsan
yukarıdaki iletişime yaz; belirttiğin adresin bekleyen verilerini kaldırabiliriz. Çocukların cinsel istismarına ve sömürülmesine
karşı standartlarımız ve nasıl bildirileceği [çocuk güvenliği sayfasındadır](/child-safety).

## 12a. Verilerini ve "hesabını" silme

MIGA'da hesap yoktur, dolayısıyla kapatılacak bir hesap da yoktur. Kimliğin cihazındaki bir anahtardır; Ayarlar'daki
"Bu cihazı temizle" onu ve kişilerini, sohbetlerini ve ayarların çoğunu cihazdan siler. Aktarıcıdaki veri 30 gün (Android bildirim kaydı 90 gün) içinde kendiliğinden, istek üzerine
daha erken silinir; yedekler en çok 7 gün içinde döner. Ayrıntılar: [veri silme sayfası](/data-deletion).

## 13. Güvenlik ve sınırlar

Mesajlar cihazda modern, standart algoritmalarla şifrelenir (bkz.
[docs/PROTOCOL.md](https://github.com/Vniverse77/MIGA/blob/master/docs/PROTOCOL.md)). Aktarıcı ve web uygulaması açık
kaynaktır, ne yaptıklarını kontrol edebilirsin. MIGA erken test aşamasındadır ve güvenlik denetiminden geçmemiştir.
Sürüm 0'da ileriye dönük gizlilik (forward secrecy) yoktur: gizli anahtarın çalınır ve şifreli mesajların kaydedilmişse
okunabilir. Bazı ülkelerde mesajlaşma uygulamaları engellidir ve kullanmak cezalandırılabilir. Güvenliğin buna bağlıysa
MIGA'ya güvenme. Seni riske atan bir ihlal olursa, kanunun gerektirdiği şekilde sana ve otoriteye bildiririz. Güvenlik
sorunu bildirmek için [SECURITY.md](https://github.com/Vniverse77/MIGA/blob/master/SECURITY.md).

## 14. Değişiklikler

Politika değişirse yeni sürüm burada yeni tarihle yayımlanır. Eski sürümler GitHub'daki açık kaynak geçmişinde kalır.

## 15. Türk hukuku: barındırma, kayıtlar ve mesajlaşma kuralları

Aktarıcı Türkiye'de çalışır; bu yüzden Türk kuralları uygulanabilir. Sade anlatımla ve hukuki tavsiye olmadan:

- **5651 sayılı Kanun (internet yayınları).** "Yer sağlayıcı", barındırdığı hizmetlerin trafik bilgisini saklamak
  (kanun süreyi en az bir, en fazla iki yıl olarak belirler, ayrıntı yönetmeliktedir), mahkeme veya yetkili merciin
  kaldırılmasını istediği içeriği kaldırmak ve hukuka uygun taleplere yanıt vermek zorundadır. MIGA aktarıcısı yalnızca
  şifreli mesajları en fazla 30 gün saklar, erişim kaydı tutmaz ve IP adreslerini diske yazmaz (bölüm 3 ve 4). MIGA'nın
  bu kanun kapsamında yer sağlayıcı ya da erişim sağlayıcı sayılıp sayılmadığına henüz karar vermedik. Sayılırsak veya
  yetkili makam öyle derse, kayıt tutmaya başlamadan önce bu politika değiştirilir (bölüm 8). Cloudflare ve sunucu
  barındırıcısı kendi kayıtlarını tutar.
- **Elektronik haberleşme kuralları (5809 sayılı Kanun, BTK).** MIGA internet tabanlı bir mesajlaşma uygulamasıdır ve
  işletici bir telekomünikasyon işletmecisi değildir. BTK'nın mesajlaşma hizmetlerine ilişkin kurallarının (ör. yetkilendirme,
  bildirim ya da yerel temsilci) küçük bir açık kaynak hizmete uygulanıp uygulanmadığı belirsizdir. Herhangi bir yetkilendirme için başvurmadık.
- **KVKK (6698 sayılı Kanun).** İşletici şu anda VERBİS'e kayıt olmamıştır; küçük veri sorumlularına tanınan istisnanın
  geçerli olduğunu düşünüyoruz, bu doğrulanacaktır. Aydınlatma metni, haklarınız ve başvuru yolu
  [KVKK sayfasındadır](/kvkk).

## 16. Şifreli mesajlaşmayı kısıtlayan ülkelerde kullanım

MIGA kullandığınızı gizlemez ve sansürü aşmak için tasarlanmamıştır. Bazı ülkelerde (örneğin Türkmenistan) şifreli
mesajlaşma uygulamaları, VPN'ler ve bazı yabancı hizmetler engellenir, izlenir ya da cezalandırılır; cihazlar da
denetlenebilir. MIGA'yı kullanmak ya da telefonda bulundurmak sizi riske atabilir. Kendi kararınızı verin; güvenliğiniz
buna bağlıysa MIGA'ya güvenmeyin. İşletici sizi yerel hukuktan ya da cihaz aramasından koruyamaz.

## 17. Şifreleme yazılımı ve ihracat kuralları

MIGA şifreleme içerir ve herkesin indirebileceği açık kaynak olarak yayımlanır. ABD İhracat İdaresi Düzenlemeleri'nde
(EAR) kamuya açık şifreleme kaynak kodu genellikle EAR kapsamı dışındadır; EAR 742.15(b) kapsamındaki e-posta bildirimi
yalnızca "standart olmayan" kriptografi için gerekir ve MIGA standart, yayımlanmış algoritmalar kullanır. AB çift
kullanımlı ürün kurallarında da kamuya açık yazılım için benzer istisnalar vardır. Kendi ülkenizin ithalat, ihracat ve
kullanım kurallarına uymak sizin sorumluluğunuzdadır. Bu bizim anlayışımızdır, garanti değildir.

Bu metin bağımsız bir geliştirici tarafından hazırlanmıştır. Hukuki tavsiye değildir; henüz bir avukat incelemedi.
