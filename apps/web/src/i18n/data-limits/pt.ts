import type { DataLimitsMessages } from "./en";

/** Messages of Administration → Data limits (pt). */
export const dataLimitsPt = {
  "dl.tab": "Limites de dados",
  "dl.intro":
    "O tamanho máximo da área de um projeto, dos seus dados de mapa e dos ficheiros enviados; uma alteração aplica-se de imediato, sem reiniciar. Os limites que protegem o próprio servidor, como a memória e os tempos limite, ficam nas definições do servidor.",
  "dl.osmMaxAreaKm2": "Área importação OSM",
  "dl.osmPbfMaxMb": "Tamanho ficheiro OSM",
  "dl.areaMaxMb": "Dados área projeto",
  "dl.demMaxAreaKm2": "Área importação elevação",
  "dl.demUploadMaxMb": "Tamanho ficheiro elevação",
  "dl.populationMaxAreaKm2": "Área importação população",
  "dl.populationUploadMb": "Tamanho ficheiro população",
  "dl.mslabMaxMb": "Tamanho ficheiro projeto",
  "dl.unitKm2": "km²",
  "dl.unitMb": "MB",
  "dl.inForceOwn": "Em vigor: {value} {unit}, definido aqui.",
  "dl.inForceDefault": "Em vigor: {value} {unit}, o padrão do servidor.",
  "dl.serverDefault": "Padrão do servidor: {value} ({env}).",
  "dl.range": "Permitido: de {min} a {max}.",
  "dl.emptyHint":
    "Deixe um campo vazio para usar o padrão do servidor. Um país inteiro com todo o detalhe precisa de dezenas de gigabytes: desenhe os corredores como «Só estradas principais e ferrovias».",
} satisfies DataLimitsMessages;
