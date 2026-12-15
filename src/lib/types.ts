export type GiverRole = "me" | "partner";
export type PromiseAuthor = "me" | "partner" | "both";
export type MomentCategory = "together" | "me" | "partner";

export interface Gift {
  id: string;
  title: string;
  price: number;
  gift_date: string;
  occasion: string | null;
  giver: GiverRole;
  item_url: string | null;
  image_url: string | null;
  notes: string | null;
  is_public: boolean;
  created_at: string;
}

export interface PromiseItem {
  id: string;
  content: string;
  author: PromiseAuthor;
  is_completed: boolean;
  completed_at: string | null;
  proof_image_url: string | null;
  is_public: boolean;
  created_at: string;
}

export interface Moment {
  id: string;
  content: string;
  category: MomentCategory;
  moment_date: string;
  images: string[];
  is_public: boolean;
  created_at: string;
}

export interface Anniversary {
  id: string;
  title: string;
  target_date: string;
  is_lunar: boolean;
  lunar_month: number | null;
  lunar_day: number | null;
  repeat_yearly: boolean;
  remind_days_before: number[];
  is_public: boolean;
  created_at: string;
}

export interface Photo {
  id: string;
  image_url: string;
  caption: string | null;
  taken_date: string | null;
  is_public: boolean;
  created_at: string;
}
