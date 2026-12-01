// SMS allowances count transport segments. GSM extension characters use two
// septets; other text uses UTF-16 code units, including both halves of emoji.
const GSM = new Set("@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà");
const EXTENDED = new Set("\f^{}\\[~]|€");

export function smsSegments(text: string) {
  let septets = 0;
  for (const character of text) {
    if (GSM.has(character)) septets++;
    else if (EXTENDED.has(character)) septets += 2;
    else return Math.max(1, Math.ceil(text.length / (text.length <= 70 ? 70 : 67)));
  }
  return Math.max(1, Math.ceil(septets / (septets <= 160 ? 160 : 153)));
}
