import type { Diet, OrderStatus, VegType } from '@twiggy/shared';

export interface User {
  id: string;
  email: string;
  name: string;
  city: string;
  area: string;
  address: string;
  diet: Diet;
  allergens: string[];
  budget: number;
}

export interface CartItem {
  dish_id: string;
  name: string;
  veg_type: VegType;
  spice_level: number;
  allergens: string[];
  price: number;
  quantity: number;
  line_total: number;
  image_url: string;
}

export interface Cart {
  restaurant: { id: string; name: string; is_open: boolean } | null;
  items: CartItem[];
  item_count: number;
  total: number;
  eta_minutes: number;
  budget: number;
  budget_left: number;
  version: number;
}

export interface Preview {
  confirmation_id: string;
  expires_at: string;
  expires_in_seconds: number;
  restaurant: { id: string; name: string };
  items: CartItem[];
  total: number;
  eta_minutes: number;
  delivery_address: string;
  warnings: string[];
  requires_second_confirmation: boolean;
}

export interface Order {
  order_id: string;
  status: OrderStatus;
  status_label: string;
  restaurant: { id: string; name: string };
  items: Array<{ dish_id: string; name: string; quantity: number; unit_price: number; line_total: number }>;
  total: number;
  delivery_address: string;
  placed_at: string;
  eta_minutes: number;
  minutes_remaining: number;
  stage_progress: number;
  can_cancel: boolean;
  timeline: Array<{ status: OrderStatus; at: string }>;
}

/** A dish as search and menus return it. */
export interface Dish {
  id: string;
  name: string;
  veg_type: VegType;
  jain_friendly?: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes?: number;
  rating: number;
  eta_minutes: number;
  image_url: string;
  restaurant_id?: string;
  restaurant_name?: string;
}

export interface Restaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  rating: number;
  is_open: boolean;
  open_hours: string;
  price_band: number;
  distance_km: number;
  eta_minutes: number;
  description_untrusted: string;
  description_flagged: boolean;
  cover_url: string;
}

export interface SearchResult {
  city: string;
  total_matches: number;
  results: Array<Restaurant & { matching_dish_count: number; top_dishes: Dish[] }>;
  note: string;
}

export interface MenuResult {
  restaurant: Restaurant;
  dishes: Dish[];
  hidden: { count: number; diet: number; allergen: Record<string, number>; filter: number };
}

export interface GroupView {
  code: string;
  host: string;
  restaurant: { id: string; name: string; cuisine: string };
  rules: string;
  open: boolean;
  expires_at: string;
  items: Array<{ id: number; name: string; dish_id: string; dish: string; quantity: number; price: number; mine?: boolean }>;
}

export interface Meta {
  cities: Array<{ name: string; areas: string[] }>;
  diets: Array<{ value: Diet; label: string }>;
  allergens: Array<{ value: string; label: string }>;
  simulator_speed?: number;
}
