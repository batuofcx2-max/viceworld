# Vice World Mobile — hafif Android sürümü

Özgün **Porto Mercan** şehrinde geçen küçük bir açık dünya oyununun ilk aşaması.
Çizim WebGL ile yapılır, Android uygulaması oyunu tam ekran bir WebView içinde çalıştırır.

> **Bu sürüm Unreal Engine sürümü değildir.** Bulutta derlenebilmesi için hazırlanmış, grafikleri sade bir sürümdür.

## Telefona kurma

1. Telefonda bu sayfanın sağındaki / altındaki **Releases** bölümünü açın ve en yeni sürümü seçin.
2. **Assets** altından `ViceWorldMobile-Lite.apk` dosyasını indirin.
3. İndirilen dosyaya dokunun. Android "bilinmeyen uygulamaları yükle" izni isterse, dosyayı açtığınız uygulama (tarayıcı veya Dosyalar) için izin verin.
4. Play Protect, mağaza dışı bir uygulama olduğu için uyarı gösterebilir.
5. Güncellerken "Uygulama yüklenmedi" hatası alırsanız imza anahtarı değişmiştir: eski sürümü kaldırıp yeniden kurun (kayıt silinir).

Gereksinim: Android 7.0 veya üstü, güncel *Android System WebView*. İnternet izni istemez, çevrimdışı çalışır.

## Oynanış

| Yaya | Araçta |
|---|---|
| Sol çubuk: yürü | Sol çubuk: direksiyon |
| Ekranın sağında sürükle: kamera | GAZ, FREN (durunca geri vites), EL FR. |
| ZIPLA, KOŞ | KAMERA: takip / sürücü görünümü |
| BİN, BAŞLA (yaklaşınca görünür) | İN (yavaşken), BAŞLA |

Sol üstteki **II** düğmesi veya Android geri tuşu oyunu duraklatır ve kaydeder. Oyun ayrıca görev olaylarında, arka plana alındığında ve dakikada bir otomatik kaydeder.

Görevler: **Eve Dönüş** (ana görev, $1.500), ardından **Zaman Dar** (zamanlı, $2.500) ve **Körfez Turu** (yarış, $3.000). Sarı işarete gidip BAŞLA'ya dokunun.

## Bu sürümde olanlar ve olmayanlar

Var: yürüme, koşma, zıplama, bir sürülebilir araba, 36 bloklu şehir bölgesi, çarpışma, üç görev, para, cihazda kayıt, dikey tarayıcıda otomatik yan çevirme.

Henüz yok: ses ve müzik, trafik, yayalar, polis, silah ve dövüş, bina içleri, harita ekranı, birden fazla araç, ayarlar menüsü, çok oyunculu.

## Testler

```sh
node --test tests/logic.test.js tests/session.test.js     # kurallar, fizik, kayıt; üç görev baştan sona
PLAYWRIGHT_PATH=/yol/playwright node tests/e2e.js         # tarayıcıda çoklu dokunuş
python3 scripts/emulator_smoke.py build/ViceWorldMobile-Lite.apk build/smoke   # bağlı cihaz / öykünücü
```

Her `main` gönderiminde GitHub Actions ([.github/workflows/apk.yml](.github/workflows/apk.yml)):
testleri çalıştırır → APK'yı derleyip imzalar → paketi denetler → Android 14 öykünücüsüne kurup dokunuşlarla oynar.
Hepsi geçerse indirilebilir bir sürüm (Release) oluşturur. Günlükler ve ekran görüntüleri `ci-output` dalındadır.

Öykünücü denemesi gerçek telefon denemesinin yerini tutmaz; kare hızı, ısınma ve dokunma hissi yalnızca telefonda ölçülebilir.

## Yerelde derleme

JDK 17+, Android SDK (build-tools ve bir platform), Python 3 ve `zip` gerekir. Gradle kullanılmaz.

```sh
ANDROID_HOME=/yol/Android/sdk scripts/build_apk.sh
```

İlk derlemede `signing/` altında bir geliştirme anahtarı üretilir. Anahtar depoya eklenmez.

Tarayıcıda denemek için `app/assets/index.html` dosyasını açmanız yeterlidir (WASD, boşluk, E, F, C, Esc).

## Klasörler

| Yol | İçerik |
|---|---|
| `app/assets/logic.js` | Şehir, fizik, görev, kayıt ve dokunma kuralları |
| `app/assets/session.js` | Oyun akışı ve kamera |
| `app/assets/render.js` | WebGL çizimi |
| `app/assets/game.js` | HUD, menüler, dokunma olayları |
| `app/java/` | Android uygulaması (tek etkinlik) |
| `data/missions.json` | Görevler (`python3 scripts/make_assets.py` ile `missions.js` üretilir) |
| `scripts/`, `tests/` | Derleme ve denetim betikleri, testler |

Tüm şehir, karakterler, görevler ve simge özgündür.
