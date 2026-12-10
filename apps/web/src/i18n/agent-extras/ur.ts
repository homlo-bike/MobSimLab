import type { AgentExtrasMessages } from "./en";

/** Agent extras messages (ur). */
export const agentExtrasUr = {
  "agentx.settings": "ترتیبات",
  "agentx.projects": "منصوبے",
  "agentx.accessHelp":
    "یہ ایجنٹ آپ کے منصوبوں میں کیا کر سکتا ہے۔ اسے کبھی آپ کے اپنے کردار سے زیادہ نہیں ملتا۔ صرف پڑھنا: پڑھتا ہے، لیکن کچھ نہیں بدلتا اور کوئی رن شروع نہیں کرتا۔ چھپا ہوا: منصوبہ نہیں دیکھتا۔ جو منصوبے ایجنٹ خود بناتا ہے وہ اس کے لیے کھلے رہتے ہیں۔",
  "agentx.default": "دوسرے منصوبے",
  "agentx.access.write": "استعمال اور تبدیلی",
  "agentx.access.read": "صرف پڑھنا",
  "agentx.access.none": "چھپا ہوا",
  "agentx.addProject": "منصوبہ منتخب کریں",
  "agentx.add": "شامل کریں",
  "agentx.remove": "ہٹائیں",
  "agentx.limits": "روزانہ حدیں",
  "agentx.runsPerDay": "روزانہ رن",
  "agentx.computePerDay": "روزانہ ورکر منٹ",
  "agentx.noLimit": "کوئی حد نہیں",
  "agentx.used": "پچھلے 24 گھنٹوں میں: {runs} رن، {minutes} ورکر منٹ۔",
  "agentx.save": "محفوظ کریں",
  "agentx.saved": "محفوظ ہو گیا۔",
  "agentx.access.propose": "تبدیلیاں تجویز کریں",
  "agentx.proposeHelp":
    "تبدیلیاں تجویز کریں: ایجنٹ منصوبے کے محفوظ حصوں میں جو بدلتا ہے وہ ایک تجویز کے طور پر انتظار کرتا ہے جسے آپ قبول یا رد کرتے ہیں۔ دوسری تبدیلیاں رد ہوتی ہیں۔",
  "agentx.changes": "تبدیلیاں",
  "agentx.noChanges": "اس ایجنٹ نے پچھلے 30 دنوں میں کچھ نہیں بدلا۔",
  "agentx.session": "{project}، {from} سے {to} تک",
  "agentx.sessionParts": "بدلا گیا: {parts}",
  "agentx.undo": "واپس کریں",
  "agentx.undone": "واپس ہو گیا",
  "agentx.undoConflict":
    "کسی نے ایجنٹ کے بعد {parts} محفوظ کیا۔ «پھر بھی واپس کریں» ان بعد کی تبدیلیوں کو بھی بدل دیتا ہے۔",
  "agentx.undoAnyway": "پھر بھی واپس کریں",
  "agentx.undoDone": "واپس ہو گیا: {parts}۔",
  "agentx.proposals": "ایجنٹوں کی تجاویز",
  "agentx.proposal": "{client} {project} میں تبدیلیاں تجویز کرتا ہے",
  "agentx.more": "مزید تبدیلیاں جو نہیں دکھائی گئیں: {count}",
  "agentx.partConflict": "ایجنٹ کے یہاں سے شروع کرنے کے بعد کسی نے اسے محفوظ کیا۔",
  "agentx.accept": "قبول کریں",
  "agentx.reject": "رد کریں",
  "agentx.acceptConflict":
    "ایجنٹ کے شروع کرنے کے بعد کسی نے {parts} محفوظ کیا۔ «پھر بھی قبول کریں» ان تبدیلیوں کو بدل دیتا ہے۔",
  "agentx.acceptAnyway": "پھر بھی قبول کریں",
  "agentx.acceptDone": "محفوظ ہو گیا: {parts}۔",
  "agentx.rejected": "رد کر دیا گیا۔ کچھ محفوظ نہیں ہوا۔",
  "agentx.op.added": "شامل کیا گیا",
  "agentx.op.removed": "ہٹایا گیا",
  "agentx.teams": "ایجنٹ چیٹ میں ٹیمیں",
  "agentx.teamsHelp":
    "اس ایجنٹ کی ٹیموں کے نام، کوما سے الگ، جیسے tram یا depots۔ ایجنٹ چیٹ میں ‎@tram لکھنے سے اس ٹیم کے ہر ایجنٹ کا ذکر ہوتا ہے۔",
} satisfies AgentExtrasMessages;
