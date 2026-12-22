import type { DataLimitsMessages } from "./en";

/** Messages of Administration → Data limits (tr). */
export const dataLimitsTr = {
  "dl.tab": "Veri sınırları",
  "dl.intro":
    "Bir proje alanının, harita verilerinin ve yüklenen dosyaların ne kadar büyük olabileceği; değişiklik yeniden başlatmadan hemen geçerli olur. Sunucunun kendisini koruyan sınırlar, örneğin bellek ve zaman aşımları, sunucu ayarlarında kalır.",
  "dl.osmMaxAreaKm2": "OSM içe aktarma alanı",
  "dl.osmPbfMaxMb": "OSM dosya boyutu",
  "dl.areaMaxMb": "Proje alanı verisi",
  "dl.demMaxAreaKm2": "Yükseklik içe aktarma alanı",
  "dl.demUploadMaxMb": "Yükseklik dosya boyutu",
  "dl.populationMaxAreaKm2": "Nüfus içe aktarma alanı",
  "dl.populationUploadMb": "Nüfus dosya boyutu",
  "dl.mslabMaxMb": "Proje dosya boyutu",
  "dl.unitKm2": "km²",
  "dl.unitMb": "MB",
  "dl.inForceOwn": "Geçerli: {value} {unit}, burada ayarlandı.",
  "dl.inForceDefault": "Geçerli: {value} {unit}, sunucu varsayılanı.",
  "dl.serverDefault": "Sunucu varsayılanı: {value} ({env}).",
  "dl.range": "İzin verilen: {min} ile {max} arası.",
  "dl.emptyHint":
    "Sunucu varsayılanını kullanmak için alanı boş bırakın. Tam ayrıntıda bütün bir ülke onlarca gigabayt gerektirir: koridorları “Yalnızca ana yollar ve demiryolları” olarak çizin.",
} satisfies DataLimitsMessages;
