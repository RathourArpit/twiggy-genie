export interface ContextualSuggestion {
  slot: "breakfast" | "lunch" | "evening_snack" | "dinner" | "late_night";
  label: string;
  ist_hour: number;
  recommended_cuisines: string[];
  quick_prompts: string[];
}

export function getTimeOfDaySuggestions(now = new Date()): ContextualSuggestion {
  const hourStr = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    hour12: false,
  }).format(now);
  const hour = Number(hourStr);

  if (hour >= 6 && hour < 11) {
    return {
      slot: "breakfast",
      label: "Good Morning — Fresh Breakfast Picks",
      ist_hour: hour,
      recommended_cuisines: ["South Indian", "Healthy"],
      quick_prompts: [
        "Light South Indian breakfast under ₹250",
        "Something healthy and mild for morning",
        "Idli or dosa jo jaldi aa jaye",
      ],
    };
  }
  if (hour >= 11 && hour < 16) {
    return {
      slot: "lunch",
      label: "Lunchtime — Quick & Filling Meals",
      ist_hour: hour,
      recommended_cuisines: ["Biryani", "North Indian", "Healthy"],
      quick_prompts: [
        "Order something spicy under ₹300 arriving in 30 mins",
        "A light lunch bowl under ₹350",
        "Kuch tasty biryani dikhao mere budget mein",
      ],
    };
  }
  if (hour >= 16 && hour < 19) {
    return {
      slot: "evening_snack",
      label: "Chai-Time Cravings — Street Food & Sweets",
      ist_hour: hour,
      recommended_cuisines: ["Street Food", "Desserts", "Chinese"],
      quick_prompts: [
        "Crispy street food snack under ₹200",
        "A dessert under ₹150",
        "Shaam ke liye kuch chatpata aur fast",
      ],
    };
  }
  if (hour >= 19 && hour < 23) {
    return {
      slot: "dinner",
      label: "Dinner Time — Comfort & Specials",
      ist_hour: hour,
      recommended_cuisines: ["North Indian", "Biryani", "Chinese", "Seafood"],
      quick_prompts: [
        "Best rated dinner under ₹350",
        "Chinese food safe for my allergies",
        "Dinner ke liye kuch spicy under ₹300",
      ],
    };
  }
  return {
    slot: "late_night",
    label: "Late Night — Open Until 2 AM",
    ist_hour: hour,
    recommended_cuisines: ["Biryani", "South Indian", "Street Food", "Chinese"],
    quick_prompts: [
      "What's open late night right now?",
      "Quick comfort food under ₹300",
      "Raat ki bhookh — kuch fast & tasty bhejo",
    ],
  };
}
