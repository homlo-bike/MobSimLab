import type { DataLimitsMessages } from "./en";

/** Messages of Administration → Data limits (mr). */
export const dataLimitsMr = {
  "dl.tab": "डेटा मर्यादा",
  "dl.intro":
    "प्रकल्प क्षेत्र, त्याचा नकाशा डेटा आणि अपलोड केलेल्या फायली किती मोठ्या असू शकतात; बदल लगेच, पुन्हा सुरू न करता, लागू होतो. सर्व्हरचेच संरक्षण करणाऱ्या मर्यादा, जसे मेमरी आणि टाइमआउट, सर्व्हरच्या सेटिंग्जमध्ये राहतात.",
  "dl.osmMaxAreaKm2": "OSM आयात क्षेत्र",
  "dl.osmPbfMaxMb": "OSM फाइल आकार",
  "dl.areaMaxMb": "प्रकल्प क्षेत्र डेटा",
  "dl.demMaxAreaKm2": "उंची आयात क्षेत्र",
  "dl.demUploadMaxMb": "उंची फाइल आकार",
  "dl.populationMaxAreaKm2": "लोकसंख्या आयात क्षेत्र",
  "dl.populationUploadMb": "लोकसंख्या फाइल आकार",
  "dl.mslabMaxMb": "प्रकल्प फाइल आकार",
  "dl.unitKm2": "चौ. किमी",
  "dl.unitMb": "MB",
  "dl.inForceOwn": "लागू: {value} {unit}, इथे ठरवलेले.",
  "dl.inForceDefault": "लागू: {value} {unit}, सर्व्हरचे डीफॉल्ट.",
  "dl.serverDefault": "सर्व्हर डीफॉल्ट: {value} ({env}).",
  "dl.range": "परवानगी: {min} ते {max}.",
  "dl.emptyHint":
    "सर्व्हर डीफॉल्ट वापरण्यासाठी क्षेत्र रिकामे ठेवा. पूर्ण तपशीलात संपूर्ण देशाला दहापट गिगाबाइट लागतात: कॉरिडॉर “फक्त मुख्य रस्ते आणि रेल्वे” म्हणून काढा.",
} satisfies DataLimitsMessages;
