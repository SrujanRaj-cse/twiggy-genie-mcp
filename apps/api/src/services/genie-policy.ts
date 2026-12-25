export function isExplicitOrderConfirmation(message: string): boolean {
  const normalized = message.trim().toLowerCase().replace(/[.!?]+$/g, "").replace(/\s*,\s*/g, " ").replace(/\s+/g, " ").trim();
  if (/\b(?:no|not|never|cancel|stop|later|maybe|don't|do not|dont)\b/.test(normalized)) return false;
  return /^(?:yes|yeah|yep|confirm|confirmed|haan|han|ha|theek hai|kar do|place it|go ahead|yes please|yes go ahead|yes place it|yes do it|yes confirm|yes place the order|haan confirm|han confirm|ha confirm|haan kar do|please place it|please place the order)(?: please)?$/.test(normalized);
}

export function isExplicitHighAmountAcknowledgement(message: string): boolean {
  const normalized = message.trim().toLowerCase();
  if (/\b(?:no|not|never|cancel|stop|don't|do not|dont|refuse|reject)\b/.test(normalized)) return false;
  return /\b(?:confirm|acknowledge|accept|agree|proceed|place|order)\b/.test(normalized) &&
    /(?:₹\s?2,?000|rs\.?\s?2,?000|rupees?\s?2,?000|high(?:er)?\s+(?:amount|total|budget)|above\s+(?:the\s+)?budget)/.test(normalized);
}

export function isEarlierTurnConfirmation(previewTurnId: string | null | undefined, currentTurnId: string): boolean {
  return Boolean(previewTurnId && previewTurnId !== currentTurnId);
}

export function istMealPeriod(date = new Date()): string {
  const hour = Number(new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", hourCycle: "h23" }).format(date));
  if (hour >= 5 && hour < 11) return "breakfast";
  if (hour >= 11 && hour < 16) return "lunch";
  if (hour >= 16 && hour < 19) return "evening chai and snacks";
  return "dinner";
}
