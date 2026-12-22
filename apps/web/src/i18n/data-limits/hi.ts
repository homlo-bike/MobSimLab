import type { DataLimitsMessages } from "./en";

/** Messages of Administration → Data limits (hi). */
export const dataLimitsHi = {
  "dl.tab": "डेटा सीमाएँ",
  "dl.intro":
    "किसी परियोजना क्षेत्र, उसके मानचित्र डेटा और अपलोड की गई फ़ाइलों का अधिकतम आकार; बदलाव तुरंत, बिना पुनः आरंभ के, लागू होता है। सर्वर की अपनी सुरक्षा वाली सीमाएँ, जैसे मेमोरी और टाइमआउट, सर्वर की सेटिंग्स में रहती हैं।",
  "dl.osmMaxAreaKm2": "OSM आयात क्षेत्र",
  "dl.osmPbfMaxMb": "OSM फ़ाइल आकार",
  "dl.areaMaxMb": "परियोजना क्षेत्र डेटा",
  "dl.demMaxAreaKm2": "ऊँचाई आयात क्षेत्र",
  "dl.demUploadMaxMb": "ऊँचाई फ़ाइल आकार",
  "dl.populationMaxAreaKm2": "जनसंख्या आयात क्षेत्र",
  "dl.populationUploadMb": "जनसंख्या फ़ाइल आकार",
  "dl.mslabMaxMb": "परियोजना फ़ाइल आकार",
  "dl.unitKm2": "वर्ग किमी",
  "dl.unitMb": "MB",
  "dl.inForceOwn": "लागू: {value} {unit}, यहाँ तय।",
  "dl.inForceDefault": "लागू: {value} {unit}, सर्वर का डिफ़ॉल्ट।",
  "dl.serverDefault": "सर्वर डिफ़ॉल्ट: {value} ({env})।",
  "dl.range": "अनुमत: {min} से {max} तक।",
  "dl.emptyHint":
    "सर्वर डिफ़ॉल्ट उपयोग करने के लिए फ़ील्ड खाली छोड़ें। पूरे देश को पूरे विवरण में दसियों गीगाबाइट चाहिए: गलियारों को “केवल मुख्य सड़कें और रेलवे” के रूप में बनाएँ।",
} satisfies DataLimitsMessages;
