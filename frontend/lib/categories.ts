import { CircleHelp, Droplets, Lightbulb, Trash2, TrafficCone, Waves, Zap, type LucideIcon } from "lucide-react";

/** Keep in sync with DOMAIN.categories in backend/src/assistant/domain.ts. */
export const CATEGORIES: Record<string, { hi: string; en: string; icon: LucideIcon }> = {
  roads: { hi: "सड़क", en: "Road", icon: TrafficCone },
  water: { hi: "पानी", en: "Water", icon: Droplets },
  garbage: { hi: "कचरा", en: "Garbage", icon: Trash2 },
  electricity: { hi: "बिजली", en: "Electricity", icon: Zap },
  streetlight: { hi: "स्ट्रीटलाइट", en: "Streetlight", icon: Lightbulb },
  drainage: { hi: "नाली", en: "Drainage", icon: Waves },
  other: { hi: "अन्य", en: "Other", icon: CircleHelp },
};

export const categoryOf = (key: string | null | undefined) => CATEGORIES[key ?? "other"] ?? CATEGORIES.other;
