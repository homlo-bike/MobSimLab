import type { Guide } from "./types";

/** The guide to the whole app in Turkish (see `en.ts`). */
export const guideTr: Guide = [
  {
    id: "start",
    title: "Başlarken",
    body: [
      "MobSimLab, toplu taşımayı gerçek bir harita üzerinde planlamanızı sağlar: otobüs, tramvay, metro ve tren hatları çizin, zamanında çalışıp çalışmadıklarını sınayın ve neye mal olduklarını ve ne getirdiklerini tahmin edin.",
      "**Proje ana sayfası** açabileceğiniz projeleri listeler. **Yeni proje** bir ad, alan, neyle başlanacağı (boş bir ağ ya da başka bir projenin kopyası) ve kullanmayı düşündüğünüz modları sorar; ardından proje **Oluştur** sekmesinde açılır. Bir projenin menüsünü açarak (⋯ düğmesi, sağ tık veya telefonda uzun basma) adını değiştirebilir, paylaşabilir, erişimi yönetebilir, çoğaltabilir, arşivleyebilir veya silebilirsiniz; ya da tüm projeyi içeren **.mslab dosyası olarak kaydet** seçeneğiyle bir kopya saklayabilir veya başka bir MobSimLab'a taşıyabilirsiniz.",
      "Sahipler ve düzenleyiciler projeyi değiştirir; yorumcular yorum ekler; izleyiciler yalnızca bakar. Her projedeki rolünüz kartında görünür.",
    ],
  },
  {
    id: "top-bar",
    title: "Üst çubuk",
    body: [
      "**MSL** sizi proje ana sayfasına geri götürür (telefonda bunu geri oku yapar). Yanında projenin adı vardır: projeyi değiştirebiliyorsanız adı değiştirmek için üzerine tıklayın, yeni adı korumak için Enter'a basın veya başka bir yere tıklayın, olduğu gibi bırakmak için Escape'e basın.",
      "Addan sonraki simge çalışmanızın kaydedilip kaydedilmediğini söyler. Her değişiklikten kısa süre sonra her şey kaydedilir; Kaydet düğmesi yoktur. **Yeşil onay** kaydedildi, **gri oklar** kaydediliyor anlamına gelir; **sarı uyarı** bağlantının koptuğunu ve MobSimLab denemeye devam ederken değişikliklerinizin bu cihazda tutulduğunu, **kırmızı hata** ise sunucunun değişikliği reddettiğini gösterir: yeniden denemek için üzerine tıklayın. Ayrıntıları okumak için simgenin üzerine gelin.",
      "Sekmeler gelir: **Simülatör**, **Oluştur**, **Şematik**, **CBS**, **Tablolar** ve **Tercihler**, ayrıca projenin kullandığı her eklenti için bir sekme. Telefonda ekranın altındadırlar.",
      "Sağda **Geri al** ve **Yinele** (ayrıca ⌘Z veya Ctrl+Z ile ⌘⇧Z veya Ctrl+Y), her modun denetimlerinin bulunduğu **zil** ve menünüzü açan resminiz vardır.",
    ],
  },
  {
    id: "menu",
    title: "Menünüz",
    body: [
      "Sağ üstteki resminize tıklayın. Resminiz kuruluşunuzun oturum açma hizmetinden gelir (örneğin Authentik); orada değiştirdiğinizde MobSimLab yenisini bir saat içinde veya bir sonraki oturum açışınızda gösterir. Resim yoksa baş harflerinizi görürsünüz.",
      "**Kullanıcı ayarları** oturum açmadan gelen adınızı, e-posta adresinizi ve rolünüzü, ayrıca dilinizi gösterir. İçindeki **Uygulama ayarları** sekmesi temayı (açık, koyu veya cihazınkini), daha büyük dokunma alanlarını, azaltılmış hareketi ve haritadaki mevcut demiryollarını içerir. Ayarlar hesabınıza kaydedilir, böylece diğer cihazlarınıza da gelir.",
      "**Bağlı ajanlar** bağladığınız yapay zekâ uygulamalarını listeler. Sahipler ve yöneticiler ayrıca **Yönetici ayarları**nı görür: kullanıcılar, kayıt kuralları ve denetim günlüğü.",
      "**Kılavuz** bu metni açar, **Turu başlat** (bir projede) ekranın her bölümünü sırayla gösterir ve **MobSimLab hakkında** sürümü, lisansı ile kaynak koda ve belgelere bağlantıları verir.",
    ],
  },
  {
    id: "map",
    title: "Harita",
    body: [
      "Taşımak için sürükleyin, yakınlaştırmak için kaydırın veya sıkıştırın; döndürmek ve eğmek için sağ tuşla ya da iki parmakla sürükleyin. **Arama** kutusu bir kasaba, sokak, istasyon veya adres bulur.",
      "**Katmanlar** düğmesi haritanın gösterebileceği her katmanı listeler: projenin hatları, istasyonları, servis hatları, otobüs durakları, depoları, sokak düzenleri ve bölgeleri, açık aracın katmanları, yardımcı katmanlar (ağın yakınındaki binalar, servis hatlarının kullandığı sokaklar) ve görüntüler. En üstteki katman en üstte çizilir: sırayı değiştirmek için bir katmanı tutamacından sürükleyin, açıp kapatın ve opaklığı için ayarlarını açın (görüntülerde ayrıca, kabartma gölgelemesi için çarpma gibi bir karışım modu). Altında, altlık haritalar grubu aynı şekilde çalışır ve her zaman katmanların altındadır: OpenFreeMap haritası (stili ayarlarından seçilir), yer ve sokak adları ve her hava ya da uydu görüntüsü. İhtiyacınız kadarını açın ve sıralayın, örneğin haritanın üzerinde hava görüntüsü, onun üzerinde adlar.",
    ],
  },
  {
    id: "street-lines",
    title: "Oluştur: karayolu hatları",
    body: [
      "**Oluştur** içinde **Karayolu hatları**nı seçerek sokaklar üzerine otobüs, BRT, troleybüs ve şehirlerarası otobüs hatları çizin. Sokak düzeyine yakınlaştırın; haritayı oynattıkça sokaklar kendiliğinden yüklenir.",
      "Modu seçin ve hatta bir ad verin, ardından durak koymak için haritaya tıklayın: güzergâh, aracın kullanabileceği sokakları izler, duraktan durağa. Bir durağı taşımak için sürükleyin. Panel hattın uzunluğunu, çalışma süresini, sefer aralığını, tarifesini ve deposunu gösterir ve sorunları listeler.",
      "**Depolar** karayolu hattı aracının bir parçasıdır: bir depo koyun ve park alanlarını ve binalarını düzenleyin; hatlar günlerine orada başlar ve orada bitirir.",
    ],
  },
  {
    id: "railways",
    title: "Oluştur: demiryolları",
    body: [
      "Tramvay, hafif raylı sistem, metro, banliyö, bölgesel, şehirlerarası ve hızlı tren hatlarını ölçekli olarak tasarlamak için **Raylı hatlar**ı seçin: istasyonlar, raylar, makaslar ve geçitler.",
      "Önce modu seçin: ray açıklığı, hatlar arası mesafe, kurp yarıçapları, eğimler, hızlar ve peronlar ondan gelir. İstasyonları, sonra aralarındaki rayları çizin ve hatların buluştuğu yerlere makas ekleyin. Düzenleyici, siz çizerken çizimi modun tasarım kurallarına göre denetler ve ray boyunca yükseklikleri ve eğimleri gösterir.",
      "Hizmet hatları rayların üzerinde çalışır: her birine duraklarını, trenini ve sefer aralığını verin, sonra **Tarifeyi yayımla**. Yayımlanan hatlar, Simülatörün, Şematiğin ve Tabloların okuduğu şeydir.",
      "Teleferikler, vapurlar veya kargo bisikletleri gibi projenin eklentilerinin diğer araçları Karayolu hatları ve Raylı hatların yanında görünür.",
    ],
  },
  {
    id: "simulator",
    title: "Simülatör",
    body: [
      "**Sistemi test et** projenin hatlarını seçtiğiniz bir dönem için çalıştırır (sabah zirvesi, öğle, akşam zirvesi, akşam veya diğer saatler) ve raylı hatların raylara sığıp sığmadığını, trenlerin ve otobüslerin zamanında çalışıp çalışmadığını, küçük gecikmelerin sönüp sönmediğini, her hattın kaç tren taşıyabileceğini ve herkesin sığıp sığmadığını söyler. Tekrarı haritada izleyin.",
      "**Yolculuk süresi A → B** ağınız üzerinde kapıdan kapıya yolculuklar planlar: önce A'ya, sonra B'ye tıklayın ve **Kalkış** veya **En geç varış** seçin.",
      "**Karayolu simülasyonu** karayolu hatlarınızı trafikte, arabalar ve trafik ışıklarıyla, depolarından çıkıp geri dönecek şekilde sunucuda çalıştırır. **Yıllar** her gün türünden tipik bir günü çalıştırır ve seçtiğiniz yıllar veya tarihler boyunca toplar.",
      "Çalıştırmalar projeyle birlikte kaydedilir, böylece başkaları da açabilir.",
    ],
  },
  {
    id: "schematic",
    title: "Şematik",
    body: [
      "**Şematik** sekmesi projenin tüm hatlarını düz ve 45° bölümlerle, aktarma noktası olarak ortak istasyonlarla bir ulaşım haritası gibi, her hattı da kendi başına bir şerit harita olarak çizer. Birbirine yakın, farklı hatlara ait aynı adlı duraklar tek bir istasyondur. Haritaları resim olarak dışa aktarın ve bölgesel ücretler için ağ haritasına ücret bölgeleri çizin.",
    ],
  },
  {
    id: "gis",
    title: "CBS",
    body: [
      "**Sokaklar**: OpenStreetMap'in yanlış olduğu yerde veya bir değişikliği denemek için bir sokağa dokunarak onu kendiniz, bölüm bölüm düzenleyin (otobüs şeritleri, tramvay rayları, arabalara kapalı). Düzeniniz hat araçları ve karayolu simülasyonu tarafından kullanılır. Aynı görünüm duraklar çevresindeki **yürüme erişimini**, her hat boyunca **durak aralıklarını** ve **gürültü haritasını** ölçer.",
      "**Bölgeler**: alanlar çizin veya içe aktarın ve onlar hakkında bildiklerinizi (nüfus, işler, arazi değeri) girin; bu, açık verilerden önceliklidir. **Talep bölgeleri** talep modelinin bölgeleridir.",
      "**Nüfus** WorldPop veya GHSL'yi ya da kendi dosyalarınızı içe aktarır ve projenin kullandığı katmanı seçer. **Harita verisi** OpenStreetMap'in ve arazi yüksekliklerinin bir kopyasını projeyle birlikte tutar; böylece araçlar daha hızlı olur ve herkes aynı veriyi görür.",
    ],
  },
  {
    id: "tables",
    title: "Tablolar",
    body: [
      "**Tablolar** sekmesi ağın özetiyle, altyapı miktarlarıyla, hizmet ve filoyla açılır. Sonra **maliyet tabloları** (inşaat ve yıllık işletme maliyetleri, düşük, orta ve yüksek), **fayda tabloları** (yolcu sayısı, GSYH, arazi değeri, vergi geliri ve işlere ve hizmetlere erişim), **talep modeli**, **bilet geliri** ve maliyetleri ve faydaları yıl yıl tartan, duyarlılık testleri ve çok ölçütlü analiz içeren **değerlendirme** gelir.",
      "Rakamlar projeyi bağlamına oturtmak için bilinçli tahminlerdir; bütçe veya öngörü değildir. Arkalarındaki her değer proje için değiştirilebilir ve kaynağı yanında gösterilir.",
    ],
  },
  {
    id: "preferences",
    title: "Tercihler",
    body: [
      "**Tercihler** sekmesi tüm projeye uygulananları içerir: açıklama ve alan, para birimi, trafikte çalışma süresi, mod başına tasarım kuralları, araçlar (projenin kullandığı katalog araçları, kendi araçlarınız ve filo), takvim ve yıllar, talep modelinin değerleri ve projenin kullandığı eklentiler. Oradaki değişiklikler değerin kullanıldığı her yerde geçerlidir; **Kitaplık değerini kullan** bir değeri geri alır.",
    ],
  },
  {
    id: "checks",
    title: "Denetimler ve yorumlar",
    body: [
      "**Zil** her modun denetimlerini, hataları önce olmak üzere, ilgili hatlar, demiryolları ve depolarla birlikte listeler. Birine gitmek için seçin.",
      "Yorumcular, düzenleyiciler ve sahipler haritaya ve çizimlere yorum bırakabilir; zil ayrıca projelerinizdeki yeni yorumları bildirir.",
    ],
  },
  {
    id: "agents",
    title: "Yapay zekâ ajanları",
    body: [
      "Menünüzdeki **Bağlı ajanlar** üzerinden Claude'u veya Model Context Protocol (MCP) konuşan başka bir uygulamayı bağlayın ve ondan durak ve hat senaryoları kurmasını, bunları yürüme kuralına göre denetlemesini, geliştirmesini ve karşılaştırmasını isteyin. Ajan kendi yapay zekâ hesabınızı kullanır; MobSimLab hiçbir yapay zekâ modelini çalıştırmaz ve ödemesini yapmaz. Bir ajanın ne yaptığını görebilir ve istediğiniz zaman bağlantısını kesebilirsiniz.",
    ],
  },
  {
    id: "more",
    title: "Daha fazla yardım",
    body: [
      "Her değeri ve yöntemi içeren tam belgeler menünüzdeki **MobSimLab hakkında**'dan bağlantılıdır. Bir şey anlatıldığı gibi çalışmazsa **Sorun bildir** de orada.",
    ],
  },
];
