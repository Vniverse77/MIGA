<!--
AVUKAT İNCELEMESİ İÇİN TASLAK. Hukuki tavsiye değildir. MIGA kodundan (web/, relay/) ve deploy/backup.sh'tan hazırlandı.
İngilizce sürüm: DELETION.md. /data-deletion sayfasında gösterilir; bu yorum görünmez.
-->
# MIGA: Verilerini Sil

Son güncelleme: 2026-11-30

> **Kısaca**
> MIGA'da hesap yok, kapatılacak bir hesap da yok. Kimliğin cihazındaki bir anahtardır. Uygulamada cihazı temizlersen
> üzerindeki her şey silinir. Sunucumuzda yalnızca teslim bekleyen şifreli iletiler durur ve en geç 30 günde kendiliğinden
> silinir. Daha erken silinmesini yazılı olarak da isteyebilirsin.

Bu sayfa, Google Play'deki Vniverse77 imzalı "MIGA" uygulaması ile web ve masaüstü uygulamaları içindir. Bkz.
[Gizlilik Politikası](/privacy).

## 1. Ne var ve nerede

| Nerede | Ne | Nasıl silinir |
|---|---|---|
| Cihazın | Gizli anahtarın, adresin, kişilerin, sohbetlerin, resimlerin, ayarların | Sen, uygulamada (bölüm 2) veya uygulamayı kaldırarak |
| Aktarıcımız (İstanbul) | Teslim edilmemiş şifreli iletiler: gönderen ve alıcı adresi, zaman, şifreli metin | Teslimde, gönderen geri aldığında veya en geç 30 gün sonra kendiliğinden; istek üzerine daha erken (bölüm 4) |
| Aktarıcımız | Boyutu ve geçerlilik süresiyle şifreli ekler | En geç 30 gün sonra kendiliğinden veya silindiğinde; istek üzerine daha erken |
| Sunucu yedekleri | Aktarıcı veritabanının günlük kopyaları | Son 7 tanesi tutulur, sonra üzerine yazılır. Silinen veri yedekte 7 gün daha kalabilir |
| Cloudflare ve sunucu barındırıcısı | Kendi politikalarına göre teknik bağlantı verisi (örneğin IP adresi ve zaman) | Bizim denetimimiz dışında; Gizlilik Politikası bölüm 6'ya bak |

Aktarıcı adını, telefon numaranı, e-posta adresini, kişilerini veya mesaj metnini okunur biçimde saklamaz; zaten
hiçbirine sahip olmaz.

## 2. Cihazındaki verileri sil

1. MIGA'yı aç, Ayarlar'a git ve **Bu cihazı temizle** seçeneğini seç (Ayarlar'ın son sayfası).
2. Onayla. Anahtarın, kişilerin, sohbetlerin, resimlerin ve ayarların bu cihazdan silinir. Geri alınamaz. Anahtarını
   tutan tek cihaz buysa ve yedek almadıysan adresin sonsuza dek kaybolur; biz dahil kimse geri getiremez.
3. Bağladığın diğer cihazlar çalışmaya devam eder. Birini kaldırmak için Ayarlar'daki Cihazlar bölümünden kaldır
   veya orada da temizle.

Uygulamayı kaldırmak (veya miga.vniverse77.com için tarayıcı verisini temizlemek) o cihazdaki her şeyi siler. Kendi
dışa aktardığın bir yedek dosyasını silmek sana aittir; MIGA bir kopyasını tutmaz.

## 3. Temizledikten sonra aktarıcıda ne olur

Bir cihazı temizlemek, kuyruktaki iletileri silmek için aktarıcıyla iletişime geçmez. Adresin için bekleyen iletiler
ve ekler, başka bir cihazına teslim edilene veya en geç 30 gün içinde süresi dolana kadar aktarıcıda kalır. Anahtarın
olmadan hiç kimse bunları okuyamaz. Henüz teslim edilmemiş gönderdiğin iletileri, temizlemeden önce sohbette "geri al"
ile geri çekebilirsin.

## 4. Aktarıcı verisinin daha erken silinmesini iste

**root@vniverse77.com** adresine yaz ve MIGA adresini belirt (Ayarlar'da görünen uzun adres). Bu adres için kuyrukta
ne olduğuna bakıp sunucuda doğrudan elle kaldırabiliriz. Mesaj metnini göremeyiz ve ona ihtiyacımız yoktur. Ücretsizdir, 30 gün içinde yanıtlarız.
7 günlük yedekteki veri değiştirilemez ve olağan döngüyle çıkar. Hesap olmadığı için kim olduğunu doğrulayamayız;
yalnızca belirttiğin adres için aktarıcıda bulunanı işleriz.

Kanun bizi veriyi saklamaya zorluyorsa (örneğin zaten alınmış bir makam talebi nedeniyle) bunu sana söyleriz.

## 5. Elimizde olmayan diğer şeyler

Bizde hesap, profil, telefon numarası, e-posta adresi, reklam kimliği veya analitik verisi yoktur; silinecek başka
bir şey de yoktur.
