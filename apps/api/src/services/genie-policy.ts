export function isExplicitOrderConfirmation(message: string): boolean {
  const normalized = message.trim().toLowerCase().replace(/[.!]+$/g, "").replace(/\s*,\s*/g, " ").trim();
  return /^(yes|yeah|yep|confirm|confirmed|haan|han|ha|theek hai|kar do|place it|go ahead)(?:\s+(?:please|it|order|the order|kar do|confirm))?$/.test(normalized);
}

export function isExplicitHighAmountAcknowledgement(message: string): boolean {
  const normalized = message.trim().toLowerCase();
  return /\b(?:confirm|acknowledge|accept|agree|proceed|place|order)\b/.test(normalized) &&
    /(?:₹\s?2,?000|rs\.?\s?2,?000|rupees?\s?2,?000|high(?:er)?\s+(?:amount|total|budget)|above\s+(?:the\s+)?budget)/.test(normalized);
}

export function istMealPeriod(date = new Date()): string {
  const hour = Number(new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", hourCycle: "h23" }).format(date));
  if (hour >= 5 && hour < 11) return "breakfast";
  if (hour >= 11 && hour < 16) return "lunch";
  if (hour >= 16 && hour < 19) return "evening chai and snacks";
  return "dinner";
}
