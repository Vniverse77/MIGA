<!--
AVUKAT İNCELEMESİ İÇİN TASLAK. Hukuki tavsiye değildir. MIGA kodundan (web/, relay/) ve deploy/backup.sh'tan hazırlandı.
İngilizce sürüm: DELETION.md. /data-deletion sayfasında gösterilir; bu yorum görünmez.
-->
# MIGA: Verilerini Sil

Son güncelleme: 2026-12-26

> **Kısaca**
> MIGA'da hesap yok, kapatılacak bir hesap da yok. Kimliğin cihazındaki bir anahtardır. Uygulamada cihazı temizlersen
> üzerindeki her şey silinir. Sunucumuzda yalnızca teslim bekleyen şifreli iletiler durur ve en geç 30 günde kendiliğinden
> silinir; Android uygulaması için bir de küçük bir bildirim kaydı vardır, o da en geç 90 günde silinir. Daha erken silinmesini yazılı olarak da isteyebilirsin.

Bu sayfa, Google Play'deki Vniverse77 imzalı "MIGA" uygulaması ile web ve masaüstü uygulamaları içindir. Bkz.
[Gizlilik Politikası](/privacy).

## 1. Ne var ve nerede

| Nerede | Ne | Nasıl silinir |
|---|---|---|
| Cihazın | Gizli anahtarın, adresin, kişilerin, sohbetlerin, resimlerin, ayarların | Sen, uygulamada (bölüm 2) veya uygulamayı kaldırarak |
| Aktarıcımız (İstanbul) | Sana veya senin tarafından gönderilen, henüz teslim edilmemiş şifreli iletiler: gönderen ve alıcı adresi, zaman, şifreli metin | Alıcının uygulaması aldığını onayladığında, gönderen "Herkesten sil" dediğinde veya en geç 30 gün sonra kendiliğinden |
| Aktarıcımız | Boyutu ve geçerlilik süresiyle şifreli ekler. Üzerlerinde adres yoktur; bu yüzden MIGA adresinle bulamayız | En geç 30 gün sonra kendiliğinden (indirilseler bile o zamana kadar durur) veya gönderen "Herkesten sil" dediğinde daha erken |
| Aktarıcımız | Yalnızca Android uygulaması: bildirim kaydı (MIGA adresin, rastgele bir anahtarın geri çevrilemeyen özeti, son kullanım zamanı) | Çevrimiçiyken uygulamada cihazı temizlediğinde veya son kullanımdan 90 gün sonra kendiliğinden |
| Sunucu yedekleri | Aktarıcı veritabanının günlük kopyaları | Son 7 tanesi tutulur, sonra üzerine yazılır. Silinen veri yedekte 7 gün daha kalabilir |
| Cloudflare ve sunucu barındırıcısı | Kendi politikalarına göre teknik bağlantı verisi (örneğin IP adresi ve zaman) | Bizim denetimimiz dışında; Gizlilik Politikası bölüm 6'ya bak |
| E-posta kutumuz | Bize yazarsan iletin ve e-posta adresin | Yanıtlamak ve asgari kaydı tutmak için gerektiği kadar saklanır; silmemizi isteyebilirsin |
| E-posta kutumuz | "Bildir" ile gönderdiğin bildirimler, e-posta adresinle birlikte | Bildirim sonuçlanınca, en geç 3 ay sonra; daha erken silinmesini bize yazarak isteyebilirsin |

Aktarıcı adını, telefon numaranı, e-posta adresini, kişilerini veya mesaj metnini okunur biçimde saklamaz; zaten
hiçbirine sahip olmaz.

## 2. Cihazındaki verileri sil

1. MIGA'yı aç, Ayarlar'a git, **Gelişmiş** sayfasını aç (Hesap grubunda, yanında "Bu cihazı temizle" yazar),
   **Buradaki her şeyi sil** düğmesine bas ve onayla.
2. Bu, cihazdan şunları siler: gizli anahtarın, adresin, kişilerin, sohbetlerin ve resimleri (yerel veritabanı), profilin,
   uygulama kilidinin kodu, bağlı cihaz listesi, engellenen ve sessize alınan listeler, sabitlemeler ve ayarların çoğu. Geri alınamaz. Anahtarını
   tutan tek cihaz buysa ve yedek almadıysan adresin sonsuza dek kaybolur; biz dahil kimse geri getiremez.
3. Temizlemek yalnızca birkaç görünüm tercihini bırakır: dil, tema, vurgu rengi, yazı boyutu ve yakınlaştırma. Uygulamayı kaldırmak veya verisini temizlemek bunları da siler.
4. Bağladığın diğer cihazlar çalışmaya devam eder. Birini kaldırmak için Ayarlar'daki Cihazlar bölümünden kaldır
   veya orada da temizle.

Uygulamayı kaldırmak (veya miga.vniverse77.com için tarayıcı verisini temizlemek) o cihazdaki her şeyi siler. Yedek dosyaları kalır: otomatik olan (Android'de Documents/MIGA klasöründe) ve kendin dışa aktardıkların. Onları kendin silersin; MIGA bir kopyasını tutmaz.

## 3. Temizledikten sonra aktarıcıda ne olur

Cihaz o anda çevrimiçiyse temizlemek, bildirim kaydını da aktarıcıdan siler; değilse kayıt son kullanımdan 90 gün sonra
silinir. Uygulamayı temizlemeden kaldırırsan da bu süre geçerlidir. Temizlemek, kuyruktaki iletileri silmek için
aktarıcıyla iletişime geçmez. Adresin için bekleyen iletiler,
başka bir cihazına teslim edilene veya en geç 30 gün içinde süresi dolana kadar aktarıcıda kalır. Ekler en geç 30 gün
sonra silinir. Anahtarın olmadan hiç kimse bunları okuyamaz. Temizlemeden önce, henüz teslim edilmemiş iletilerini geri
çekebilir ve gönderdiğin ekleri sohbette "Herkesten sil" ile silebilirsin.

## 4. Aktarıcı verisi hakkında bize sor

**support@vniverse77.com** adresine yazabilir, MIGA adresini (Ayarlar'da görünen uzun adres) ve neyin kaldırılmasını
istediğini belirtebilirsin. Aktarıcıdaki iletiler ve ekler 30 gün, bildirim kayıtları 90 gün içinde kendiliğinden silinir; bu yüzden erken silme
sözü vermeyiz.
Kendi takdirimizle ve hiçbir garanti vermeden, o adres için kuyrukta ne olduğuna elle bakıp kaldırabiliriz. Hesap
olmadığı için kim olduğunu doğrulayamayız ve bir adres gizli değildir; bu yüzden reddedebilir veya adresin sana ait
olduğunu göstermeni (örneğin o adresten bir mesaj göndermeni) isteyebiliriz. Ekleri adresle bulamayız. 7 günlük yedekteki
veri değiştirilemez ve olağan döngüyle çıkar. Mesaj metnini göremeyiz ve ona ihtiyacımız yoktur. Ücretsizdir ve 30 gün
içinde yanıtlamayı hedefleriz.

Kanun bizi veriyi saklamaya zorluyorsa (örneğin zaten alınmış bir makam talebi nedeniyle) bunu sana söyleriz.

## 5. Elimizde olmayan diğer şeyler

Bizde hesap, profil, telefon numarası, reklam kimliği veya analitik verisi yoktur. Yukarıdaki aktarıcı verisi dışında
elimizde olabilecek tek kişisel veri, bize bildirimler dahil e-postayla gönderdiğindir; isteğin üzerine sileriz.
