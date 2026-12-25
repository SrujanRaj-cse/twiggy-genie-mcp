export function isExplicitOrderConfirmation(message: string): boolean {
  const normalized = message.trim().toLowerCase().replace(/[.!?]+$/g, "").replace(/\s*,\s*/g, " ").replace(/\s+/g, " ").trim();
  if (/\b(?:no|not|never|cancel|stop|later|maybe|don't|do not|dont)\b/.test(normalized)) return false;
  return /^(?:yes|yeah|yep|confirm|confirmed|haan|han|ha|theek hai|kar do|place it|go ahead|yes please|yes go ahead|yes place it|yes do it|yes confirm|yes place the order|haan confirm|han confirm|ha confirm|haan kar do|please place it|please place the order)(?: please)?$/.test(normalized);
}

export function isExplicitHighAmountAcknowledgement(message: string, previewTotal?: number): boolean {
  const normalized = message.trim().toLowerCase();
  if (normalized.includes("?") || /\b(?:what is|why|how much|but|no|not|never|cancel|stop|don't|do not|dont|refuse|reject)\b/.test(normalized)) return false;
  if (!/\b(?:yes|yeah|yep|confirm|confirmed|acknowledge|accept|agree|proceed|place|order|haan|han|ha)\b/.test(normalized)) return false;
  if (previewTotal !== undefined && Number.isFinite(previewTotal) && previewTotal > 0) {
    const totalText = String(Math.trunc(previewTotal));
    const formattedTotal = totalText.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    const escapedTotal = [totalText, formattedTotal].map((value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    if (escapedTotal.some((value) => new RegExp(`(?:^|\\D)${value}(?:\\D|$)`).test(normalized))) return true;
  }
  return /(?:₹\s?2,?000|\brs\.?\s?2,?000|\brupees?\s?2,?000|high(?:er)?\s+(?:amount|total|budget)|above\s+(?:the\s+)?budget)/.test(normalized);
}

export function statedBudget(message: string): number | undefined {
  if (isExplicitOrderConfirmation(message) || isExplicitHighAmountAcknowledgement(message)) return undefined;
  if (/\b(?:yes|yeah|yep|confirm|confirmed|acknowledge|accept|agree|proceed|place|order|haan|han|ha)\b/i.test(message) && /(?:₹\s*[\d,]+|\b(?:rs\.?|inr|rupees?)\s*[\d,]+|\b[\d,]+\s*(?:rupees?|inr|rs\.?))/i.test(message)) return undefined;
  const currency = "(?:₹|\\brs\\b\\.?|\\binr\\b|\\brupees?\\b)";
  const patterns = [
    new RegExp(`\\b(?:under|below|within|less\\s+than|up\\s+to|at\\s+most|max(?:imum)?|budget(?:\\s+is|\\s+of)?)\\s*${currency}?\\s*([\\d,]+)`, "gi"),
    new RegExp(`${currency}\\s*([\\d,]+)`, "gi"),
    new RegExp("([\\d,]+)\\s*(?:\\brupees?\\b|\\binr\\b|\\brs\\b\\.?)", "gi"),
    new RegExp("([\\d,]+)\\s*ke\\s*andar\\b", "gi"),
  ];
  const candidates: Array<{ index: number; match: RegExpMatchArray }> = [];
  for (const pattern of patterns) {
    for (const match of message.matchAll(pattern)) if (match.index !== undefined) candidates.push({ index: match.index, match });
  }
  candidates.sort((left, right) => left.index - right.index);
  for (const { index, match } of candidates) {
    const value = match[1];
    const amount = Number(value.replaceAll(",", ""));
    if (!Number.isFinite(amount) || amount <= 0) continue;
    const precedingText = message.slice(0, index);
    if (/\b(?:above|over)\s+(?:₹\s*|\brs\.?\s*|\binr\s*|\brupees?\s*)?$/i.test(precedingText)) continue;
    const followingText = message.slice(index + match[0].length);
    if (/^\s*(?:minutes?|mins?|min|hours?|hrs?|hr)\b/i.test(followingText)) continue;
    return amount;
  }
  return undefined;
}

export function isEarlierTurnConfirmation(
  previewTurnId: string | null | undefined,
  currentTurnId: string,
  previewCreatedAt?: Date | null,
  currentTurnStartedAt?: Date,
): boolean {
  if (previewTurnId) return previewTurnId !== currentTurnId;
  return Boolean(previewCreatedAt && currentTurnStartedAt && previewCreatedAt.getTime() < currentTurnStartedAt.getTime());
}

export function istMealPeriod(date = new Date()): string {
  const hour = Number(new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", hourCycle: "h23" }).format(date));
  if (hour >= 5 && hour < 11) return "breakfast";
  if (hour >= 11 && hour < 16) return "lunch";
  if (hour >= 16 && hour < 19) return "evening chai and snacks";
  return "dinner";
}
