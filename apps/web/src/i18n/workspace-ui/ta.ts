import type { WorkspaceUiMessages } from "./en";

/** Top bar, checks and Settings messages (ta). */
export const workspaceUiTa = {
  "checks.menu": "சரிபார்ப்புகள்",
  "checks.menuCount": "சரிபார்ப்புகள்: {errors} பிழைகள், {warnings} எச்சரிக்கைகள்",
  "checks.title": "எல்லா முறைகளின் சரிபார்ப்புகள்",
  "checks.none":
    "இன்னும் சரிபார்க்க எதுவும் இல்லை. ஒரு வழித்தடம், ரயில்பாதை அல்லது பணிமனையை வரையுங்கள், அதன் சரிபார்ப்புகள் இங்கே தோன்றும்.",
  "checks.filter.all": "அனைத்தும்",
  "checks.filter.error": "பிழைகள்",
  "checks.filter.warning": "எச்சரிக்கைகள்",
  "checks.noErrors": "பிழைகள் இல்லை",
  "checks.noWarnings": "எச்சரிக்கைகள் இல்லை",
  "fix.setRadius": "ஆரம் {radius} அமை",
  "fix.widenAll": "அனைத்து வளைவுகளையும் அகலப்படுத்து",
  "fix.showPoint": "புள்ளியைக் காட்டு",
  "fix.showSteepest": "மிகச் செங்குத்தான பகுதியைக் காட்டு",
  "fix.makeElevated": "உயர்த்தப்பட்டதாக்கு",
  "fix.makeUnderground": "நிலத்தடியாக்கு",
  "fix.advice.rampLength":
    "தண்டவாளத்தை நீட்டுங்கள், அல்லது மட்ட மாற்றத்தை அதன் முனையிலிருந்து மேலும் தள்ளுங்கள்.",
  "fix.advice.stationGround":
    "நிலையத்தை உயர்த்தப்பட்டதாகவோ நிலத்தடியாகவோ ஆக்குங்கள், அல்லது தெருவை மறுசீரமையுங்கள்.",
  "fix.setStorage": "நிறுத்தும் இடமாக அமை",
  "fix.deleteTrack": "தண்டவாளத்தை நீக்கு",
  "fix.selectTrack": "தண்டவாளத்தைத் தேர்ந்தெடு",
  "fix.removeExtraPoints": "கூடுதல் புள்ளிகளை அகற்று",
  "fix.addChangeover": "அமைப்பு மாற்றப் புள்ளியைச் சேர்",
  "fix.matchLevel": "இணைந்த மட்டத்துடன் பொருத்து",
  "fix.deleteChangeover": "அமைப்பு மாற்றப் புள்ளியை நீக்கு",
  "fix.advice.joinStorage": "அதன் நிலைய தண்டவாளத்தை ஓடும் தண்டவாளத்துடன் இணையுங்கள்.",
  "fix.advice.sameGauge": "அதே அகலமுள்ள தண்டவாளத்தை இணையுங்கள்.",
  "fix.lengthenPlatform": "நடைமேடையை {length} ஆக நீட்டு",
  "fix.selectStation": "நிலையத்தைத் தேர்ந்தெடு",
  "fix.selectSwitch": "சுவிட்சைத் தேர்ந்தெடு",
  "fix.selectSignal": "சமிக்ஞையைத் தேர்ந்தெடு",
  "fix.makeMainSignal": "முதன்மைச் சமிக்ஞையாக்கு",
  "fix.deleteSignal": "சமிக்ஞையை நீக்கு",
  "fix.advice.diamondFlat": "கடக்கும் கோணத்தை மாற்றுங்கள், அல்லது ஒரு தண்டவாளத்தை வேறு மட்டத்தில் வையுங்கள்.",
  "fix.moveTo": "Move to {street}",
  "fix.moveBack": "Move back {distance}",
  "fix.lengthenStop": "Lengthen stop to {length}",
  "fix.setKerb": "Set kerb to {height}",
  "checks.lastOpened": "கடைசியாகத் திறந்தபோது இருந்தபடி",
  "checks.ruleDetail": "விதி: {rule} · {cite}",
  "checkRule.stop_spacing": "நிறுத்தங்களுக்கு இடையிலான தூரம்",
  "checkRule.stop_near_junction": "சந்திப்புக்கு சற்று முன் நிறுத்தம்",
  "checks.customGroup": "உங்கள் சொந்த விதிகள்",
  "checks.customMin": "{rule}: {what} {value}, குறைந்தபட்சம் {limit}-ஐ விடக் குறைவு.",
  "checks.customMax": "{rule}: {what} {value}, அதிகபட்சம் {limit}-ஐ விட அதிகம்.",
  "checkRule.brt_corridor": "BRT வழித்தட அமைப்பு",
  "checks.brtSide":
    "{line}: பேருந்துப் பாதை விளிம்புகளை ஒட்டிச் செல்கிறது, அங்கு திரும்பும், நிறுத்திய வாகனங்களும் சரக்கு இறக்கமும் இடையூறு செய்கின்றன. BRT Standard சாலையின் நடுவிலுள்ள பாதைக்கு அதிக மதிப்பெண் தருகிறது.",
  "checks.brtNoPassing":
    "{line}: நிலையங்களில் முந்தும் பாதை இல்லை, எனவே நடைமேடையில் நிற்கும் பேருந்து பின்னுள்ளவற்றைத் தாமதிக்கிறது, விரைவுச் சேவைகள் முந்த முடியாது. BRT Standard நிலையங்களில் முந்தும் பாதைகளைப் பரிந்துரைக்கிறது.",
  "checkRule.stop_length": "ஏற்றும் இடங்களுக்கான நிறுத்த நீளம்",
  "checkRule.step_free_stops": "நிறுத்தங்களில் படியின்றி ஏறுதல்",
  "checks.stopShort":
    "{line}: நிறுத்தம் {stop} நீளம் {length}, ஆனால் {vehicle} வாகனங்களின் {areas} ஏற்றும் இடங்களுக்கு {need} தேவை. பேருந்துகள் நிறுத்தத்துக்குப் பின் பாதையில் வரிசையில் நிற்கின்றன.",
  "checks.stopStepUp":
    "{line}: நிறுத்தம் {stop}: விளிம்பு உயரம் {kerb}, வாகனத் தளம் {floor}, மேலே ஏறும் படி {step}, {limit}-ஐ விட அதிகம். படியின்றி ஏற விளிம்பை உயர்த்தவும்.",
  "checks.stopStepDown":
    "{line}: நிறுத்தம் {stop}: விளிம்பு உயரம் {kerb}, வாகனத் தளம் {floor}-ஐ விட {step} மேலே, {limit}-ஐ விட அதிகம். விளிம்பைத் தாழ்த்தவும், இல்லையெனில் கதவுகள் அதன் மேல் திறக்காது.",
  "checkRule.platform_width": "நடைமேடை அகலம்",
  "checkRule.platform_alignment": "வளைவு அல்லது சரிவில் நடைமேடைகள்",
  "checks.platformWidthSide":
    "{mode}: பக்க நடைமேடைகள் {width} அகலம், குறைந்தபட்ச {min}-ஐ விடக் குறுகியவை ({stations}). காத்திருப்போர் விளிம்பின் ஆபத்துப் பகுதியில் நெரிசலாகின்றனர். வடிவமைப்பு விதிகளில் அகலப்படுத்தவும்.",
  "checks.platformWidthIsland":
    "{mode}: தீவு நடைமேடைகள் {width} அகலம், குறைந்தபட்ச {min}-ஐ விடக் குறுகியவை ({stations}). காத்திருப்போர் விளிம்புகளின் ஆபத்துப் பகுதிகளில் நெரிசலாகின்றனர். வடிவமைப்பு விதிகளில் அகலப்படுத்தவும்.",
  "checkRule.transfer_walk": "மாற்றத்துக்கான நடை",
  "checks.transferWalk":
    "{a}, {b} ஒன்றையொன்று கடக்கின்றன, ஆனால் அவற்றின் அருகிலுள்ள நிறுத்தங்கள் {from}, {to} {distance} தொலைவில் உள்ளன, {limit}-ஐ விட அதிகம்: வழி மாறுபவர்கள் நீண்ட தூரம் நடக்கிறார்கள். கடக்கும் இடத்தருகே ஒவ்வொரு வழிக்கும் ஒரு நிறுத்தம் வையுங்கள்.",
  "checks.spacingShort":
    "{line}: நிறுத்தங்கள் {from}, {to} இடையே {distance} தூரம் உள்ளது; இது குறைந்தபட்ச தூரமான {limit}-ஐ விடக் குறைவு.",
  "checks.spacingLong":
    "{line}: நிறுத்தங்கள் {from}, {to} இடையே {distance} தூரம் உள்ளது; இது அதிகபட்ச தூரமான {limit}-ஐ விட அதிகம்.",
  "checkRule.curve_radius": "வளைவு ஆரம்",
  "checkRule.gradient": "அதிகபட்ச சரிவு",
  "checkRule.platform_length": "மிக நீளமான ரயிலுக்கான நடைமேடை நீளம்",
  "checkRule.track_clearance": "தடங்களுக்கு இடையிலான தூரம்",
  "checkRule.switch_placement": "நேரான, சமதளத் தடத்தில் சந்திகள்",
  "checkRule.signal_spacing": "சிக்னல் இடைவெளி மற்றும் நிறுத்தும் தூரம்",
  "checkRule.level_crossings": "லெவல் கிராசிங்குகள்",
  "checkRule.terminus_turnback": "வழித்தட முனைகளில் திரும்புதல்",
  "checkRule.stabling_length": "சேமிப்புத் தட நீளம்",
  "checkRule.street_running": "சாலைப் போக்குவரத்தில் டிராம்கள்",
  "checkRule.cycling_and_rails": "சைக்கிள் ஓட்டிகளும் டிராம் தண்டவாளங்களும்",
  "checkRule.dedicated_lanes": "சாலைப் போக்குவரத்தில் பேருந்துகள்",
  "checkRule.line_directness": "நேரான வழி",
  "checkRule.swept_path": "திருப்பங்கள் மற்றும் நிறுத்தங்களில் சுழல் பாதை",
  "checks.streetLine": "சாலை வழித்தடம் · {name}",
  "checks.railway": "ரயில்பாதை",
  "checks.depot": "பணிமனை · {name}",
  "undo.undo": "செயல்தவிர்",
  "undo.redo": "மீண்டும் செய்",
  "tour.checks.title": "சரிபார்ப்புகள்",
  "tour.checks.body":
    "மணி எல்லா முறைகளின் சரிபார்ப்புகளையும் காட்டுகிறது, முதலில் பிழைகள்: சாலை வழித்தடங்கள், ரயில்பாதை, பணிமனைகள் மற்றும் செருகுநிரல்களின் வழித்தடங்கள். அது எங்கே என்று பார்க்க ஒன்றைத் தேர்ந்தெடுங்கள்.",
  "settings.serverTab": "சேவையகம்",
  "settings.server.local":
    "MobSimLab இந்தக் கணினியில் இயங்குகிறது. அதற்குப் பதிலாக இந்தப் பயன்பாட்டைப் பின்னணியில் இயங்கும் MobSimLab சேவையகத்துடன், எ.கா. Docker சேவையகத்துடன் இணைக்கலாம்.",
  "settings.server.address": "சேவையக முகவரி",
  "settings.server.connect": "இணை",
  "settings.server.note":
    "பயன்பாடு சேவையகத்தைச் சரிபார்த்து, மாறுவதற்கு முன் கேட்கும். இந்தக் கணினியில் உள்ள திட்டங்கள் இங்கேயே இருக்கும்: அவற்றை .mslab கோப்புகளாகச் சேமித்து நகர்த்துங்கள். பயன்பாட்டின் அமைப்புகளில் (⌘, அல்லது Ctrl+,) திரும்ப மாறலாம்.",
  "checks.emptyLines": "Empty street lines",
  "checks.emptyLine": "{name} has no points. Draw its route, or delete the line.",
} satisfies WorkspaceUiMessages;
