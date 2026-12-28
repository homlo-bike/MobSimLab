import type { ResultsMessages } from "./en";

/** Messages for calculated results saved with the project (ta). */
export const resultsTa = {
  "results.saved": "திட்டத்துடன் சேமிக்கப்பட்டது.",
  "results.savedAt": "திட்டத்துடன் சேமிக்கப்பட்டது, {when} அன்று கணக்கிடப்பட்டது.",
  "results.stale": "காலாவதியானது: கணக்கிட்ட பிறகு இது சார்ந்துள்ள ஒன்று மாறியுள்ளது.",
  "results.staleAt": "காலாவதியானது: {when} அன்று கணக்கிட்ட பிறகு இது சார்ந்துள்ள ஒன்று மாறியுள்ளது.",
  "results.recalculate": "மீண்டும் கணக்கிடு",
  "results.recalculating": "மீண்டும் கணக்கிடுகிறது…",
  "results.saveFailed": "திட்டத்துடன் சேமிக்க முடியவில்லை: {error}",
  "results.noRun":
    "{scenario}க்கு இன்னும் முழு உருவகப்படுத்தல் இல்லை: ஒன்று இயங்கும் வரை பயணிகள் எண்ணிக்கை சூத்திர மதிப்பீடுகளிலிருந்து வருகிறது.",
  "results.openSimLab": "Sim Lab ஐத் திற",
  "results.fromRun": "பயணிகள் எண்ணிக்கை {when} முழு உருவகப்படுத்தலில் இருந்து.",
  "results.fromOlderRun":
    "பயணிகள் எண்ணிக்கை {when} முழு உருவகப்படுத்தலிலிருந்து, Sim Lab இல் தேர்ந்தெடுத்தது (புதியது அல்ல).",
  "results.changedSinceRun":
    "{when} முழு உருவகப்படுத்தலுக்குப் பிறகு திட்டம் மாறியுள்ளது: அட்டவணைகளைப் புதுப்பிக்க Sim Lab இல் மீண்டும் இயக்கவும்.",
  "results.calculating": "கணக்கிடுகிறது",
  "results.step.railway": "இரயில்பாதை உருவாக்கப்படுகிறது",
  "results.step.service": "வார நாள் சேவை திட்டமிடப்படுகிறது",
  "results.step.timetable": "கால அட்டவணை திட்டமிடப்படுகிறது: {day}",
  "results.step.timetables": "கால அட்டவணைகள் திட்டமிடப்படுகின்றன",
  "results.step.costs": "செலவுகளுக்கான அளவுகள் கணக்கிடப்படுகின்றன",
  "results.step.benefits": "நன்மைகளுக்கான பயண நேரங்கள் கணக்கிடப்படுகின்றன",
  "results.timeLeft": "சுமார் {time} மீதம்",
  "results.sec": "{n} வி",
  "results.min": "{n} நிமி",
  "results.waitingMapData": "OpenStreetMap வரைபடத் தரவுக்காகக் காத்திருக்கிறது",
  "results.done": "முடிந்தது",
  "results.staleBar":
    "அட்டவணைகள், செலவுகள், கால அட்டவணைகள் மற்றும் வரைபடம் காலாவதியானவை: கணக்கிட்ட பிறகு திட்டம் மாறியுள்ளது.",
  "results.notCalculated":
    "இன்னும் கணக்கிடப்படவில்லை: இந்த இரயில்பாதையிலிருந்து இதுவரை எதுவும் கணக்கிடப்படவில்லை.",
  "results.notCalculatedRun":
    "இன்னும் கணக்கிடப்படவில்லை: இந்த இரயில்பாதையிலிருந்து இதுவரை எதுவும் கணக்கிடப்படவில்லை. கணக்கிட Sim Lab-இல் இயக்கவும்.",
  "results.staleBarRun":
    "அட்டவணைகள், செலவுகள், கால அட்டவணைகள் மற்றும் வரைபடம் காலாவதியானவை: கணக்கிட்ட பிறகு திட்டம் மாறியுள்ளது. அவற்றைப் புதுப்பிக்க Sim Lab-இல் இயக்கவும்.",
} satisfies ResultsMessages;
