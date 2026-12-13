// Checks lib/draftNumbers.ts. Usage, from frontend/: node scripts/check-draft.mjs
import { digitsInDraft } from "../lib/draftNumbers.ts";

const cases = [
  ["टू सेवन नाइन टू जीरो टू फाइव सेवन फोर", "279202574"],
  ["नौ आठ सात", "987"],
  ["एक दो", "एक दो"],
  ["मेरा नंबर नौ आठ सात छह पाँच, चार तीन दो एक शून्य है", "मेरा नंबर 98765 43210 है"],
  ["nine eight seven six five four three two one zero", "98765 43210"],
  ["double nine eight seven six five four three two one", "99876 54321"],
  ["सड़क पर एक बड़ा गड्ढा है, कल दो बाइक गिर गईं", "सड़क पर एक बड़ा गड्ढा है, कल दो बाइक गिर गईं"],
  ["पिन कोड तीन शून्य दो शून्य एक सात", "पिन कोड 302017"],
  ["Near the park", "Near the park"],
];
let failed = 0;
for (const [said, want] of cases) {
  const got = digitsInDraft(said);
  const ok = got.trim() === want;
  if (!ok) failed++;
  console.log(ok ? "ok  " : "FAIL", JSON.stringify(said), "->", JSON.stringify(got));
}
process.exit(failed ? 1 : 0);
