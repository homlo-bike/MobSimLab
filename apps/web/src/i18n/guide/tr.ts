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
      "Sekmeler gelir: **Sim Lab**, **Oluştur**, **Şematik**, **CBS**, **Tablolar** ve **Tercihler**, ayrıca projenin kullandığı her eklenti için bir sekme. Telefonda ekranın altındadırlar.",
      "Sağda **Geri al** ve **Yinele** (ayrıca ⌘Z veya Ctrl+Z ve ⌘⇧Z veya Ctrl+Y), **Sürüm geçmişi**, projeyi açık tutan kişiler ve menünüzü açan resminiz bulunur.",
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
      "Hatlar rayların üzerinde çalışır: her birine duraklarını, trenini ve sıklığını verin, ardından tarifelerini planlayan Sim Lab'de **Simülasyonu çalıştır**'a basın. Sim Lab, Şema ve Tablolar planlanan hatları okur.",
      "Teleferikler, vapurlar veya kargo bisikletleri gibi projenin eklentilerinin diğer araçları Karayolu hatları ve Raylı hatların yanında görünür.",
    ],
  },
  {
    id: "simulator",
    title: "Sim Lab",
    body: [
      "**Sistemi test et** projeyi sunucuda çalıştırır: simülasyon yılları boyunca bir **Tam simülasyon** ya da bir günün **Tek dönem**. Neyin hesaplanacağını işaretleyin: **En yüksek kapasiteyi bul**, **Yolcu tahminleri**, **Sokak yoğunluklarını simüle et** (trafikteki cadde hatları, depolarından çıkış ve dönüş) ve **Araç çatışmalarını say**.",
      "Mesaj konsolu her adımı çalışırken gösterir; ardından haritadaki tekrarı izleyin. Simülasyon yılları **Tercihler**, **Takvim ve yıllar** altında ayarlanır.",
      "**Yolculuk süresi A → B**, tam bir simülasyon çalıştıktan sonra ağınız üzerinde kapıdan kapıya yolculuk planlar: A'ya, sonra B'ye tıklayın ve **Kalkış** ya da **En geç varış** seçin.",
      "Çalıştırmalar, çalıştırdıkları senaryoyla birlikte **Kayıtlı simülasyonlar** altında tutulur; böylece başkaları da açabilir. Tablolar yolcu sayılarını **Yolcu tahminleri** işaretli son tam simülasyondan alır. Daha eskisini kullanmak için altındaki **Tablolarda göster** düğmesine basın.",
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
      "**Sokaklar**: Bir caddeye dokunarak onu kesim kesim kendiniz düzenleyin (otobüs, bisiklet ve tramvay şeritleri, hızlar, katener), OpenStreetMap'in yanlış olduğu yerlerde ya da bir değişikliği denemek için. Hat araçları ve yol simülasyonu sizin düzeninizi kullanır.",
      "**Bölgeler**: Alanlar çizin veya içe aktarın ve onlar hakkında bildiklerinizi girin (nüfus, iş, arazi değeri); bunlar açık verilerden önce gelir. Altında **Nüfus**, WorldPop veya GHSL ya da kendi dosyalarınızı içe aktarır ve projenin kullandığı katmanı seçer.",
      "**Talep bölgeleri**, talep modelinin bölgeleridir. Altında **Durağa yürüme** yürüme kapsamını ve durak aralıklarını, **Fırsatlara erişim** ise insanların nereye ulaşabildiğini ölçer. Gürültü haritası bir katmandır: katmanlar düğmesinden açın.",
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
      "**Proje alanı** ve **Harita verileri** (OpenStreetMap ve arazi yüksekliklerinin indirilip indirilmediği ya da canlı okunduğu) sekmenin en üstündedir.",
    ],
  },
  {
    id: "checks",
    title: "Denetimler ve yorumlar",
    body: [
      "Ekranın altındaki mesaj konsolunun **Denetimler** sekmesi her ulaşım türünün kontrollerini, önce hataları, ilgili hatlar, demiryolları ve depolarla listeler. Oraya gitmek için birini seçin.",
      "Yorumcular, Düzenleyiciler ve Sahipler haritaya ve çizimlere yorum bırakabilir. Mesaj konsolunun **Yorumlar** sekmesi bunları listeler.",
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
