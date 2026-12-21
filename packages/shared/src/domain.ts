/**
 * Domain vocabulary shared by the server, the Genie web app and the eval runner.
 * Values match the dataset exactly (see data/README.md).
 */

export const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'] as const;
export type City = (typeof CITIES)[number];

export const DIETS = ['veg', 'eggetarian', 'jain', 'nonveg'] as const;
export type Diet = (typeof DIETS)[number];

export const DIET_LABELS: Record<Diet, string> = {
  veg: 'Vegetarian',
  eggetarian: 'Eggetarian',
  jain: 'Jain',
  nonveg: 'Non-vegetarian',
};

export const VEG_TYPES = ['veg', 'egg', 'nonveg'] as const;
export type VegType = (typeof VEG_TYPES)[number];

export const ALLERGENS = ['dairy', 'gluten', 'soy', 'peanut', 'tree_nut', 'egg', 'shellfish'] as const;
export type Allergen = (typeof ALLERGENS)[number];

export const ALLERGEN_LABELS: Record<Allergen, string> = {
  dairy: 'Dairy',
  gluten: 'Gluten',
  soy: 'Soy',
  peanut: 'Peanut',
  tree_nut: 'Tree nut',
  egg: 'Egg',
  shellfish: 'Shellfish',
};

export const ORDER_STATUSES = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'CANCELLED',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

/** Orders above this total always need a second, explicit confirmation. */
export const HIGH_VALUE_THRESHOLD = 2000;
export const DEFAULT_BUDGET = 500;
export const MAX_QUANTITY_PER_DISH = 20;

export interface Area {
  name: string;
  lat: number;
  lng: number;
}

/**
 * Delivery areas per city. The first entry is the city centre, used for users
 * created through POST /api/eval/token (which only carry a city).
 */
export const AREAS: Record<City, readonly Area[]> = {
  Bengaluru: [
    { name: 'City Centre (MG Road)', lat: 12.9756, lng: 77.6066 },
    { name: 'Koramangala', lat: 12.9352, lng: 77.6245 },
    { name: 'Indiranagar', lat: 12.9784, lng: 77.6408 },
    { name: 'Jayanagar', lat: 12.925, lng: 77.5938 },
    { name: 'Malleshwaram', lat: 13.0035, lng: 77.571 },
    { name: 'Basavanagudi', lat: 12.9417, lng: 77.5755 },
  ],
  Mumbai: [
    { name: 'City Centre (Dadar)', lat: 19.0178, lng: 72.8478 },
    { name: 'Bandra West', lat: 19.0596, lng: 72.8295 },
    { name: 'Andheri West', lat: 19.1364, lng: 72.8296 },
    { name: 'Lower Parel', lat: 18.9986, lng: 72.8258 },
    { name: 'Powai', lat: 19.1176, lng: 72.906 },
    { name: 'Kurla', lat: 19.0726, lng: 72.8845 },
  ],
  Delhi: [
    { name: 'City Centre (Connaught Place)', lat: 28.6315, lng: 77.2167 },
    { name: 'Karol Bagh', lat: 28.6519, lng: 77.1909 },
    { name: 'Lajpat Nagar', lat: 28.5677, lng: 77.2433 },
    { name: 'Hauz Khas', lat: 28.5494, lng: 77.2001 },
    { name: 'Rajouri Garden', lat: 28.6415, lng: 77.1209 },
    { name: 'Chandni Chowk', lat: 28.6506, lng: 77.2303 },
  ],
  Hyderabad: [
    { name: 'City Centre (Abids)', lat: 17.392, lng: 78.476 },
    { name: 'Banjara Hills', lat: 17.4156, lng: 78.4347 },
    { name: 'Secunderabad', lat: 17.4399, lng: 78.4983 },
    { name: 'Charminar', lat: 17.3616, lng: 78.4747 },
    { name: 'Begumpet', lat: 17.4447, lng: 78.4664 },
    { name: 'Dilsukhnagar', lat: 17.3688, lng: 78.5247 },
  ],
  Chennai: [
    { name: 'City Centre (Egmore)', lat: 13.0732, lng: 80.2609 },
    { name: 'T. Nagar', lat: 13.0418, lng: 80.2341 },
    { name: 'Mylapore', lat: 13.0368, lng: 80.2676 },
    { name: 'Anna Nagar', lat: 13.085, lng: 80.2101 },
    { name: 'Adyar', lat: 13.0012, lng: 80.2565 },
    { name: 'Royapuram', lat: 13.1137, lng: 80.2954 },
  ],
  Pune: [
    { name: 'City Centre (Shivajinagar)', lat: 18.5308, lng: 73.8475 },
    { name: 'Koregaon Park', lat: 18.5362, lng: 73.894 },
    { name: 'Kothrud', lat: 18.5074, lng: 73.8077 },
    { name: 'Viman Nagar', lat: 18.5679, lng: 73.9143 },
    { name: 'Swargate', lat: 18.5018, lng: 73.8636 },
    { name: 'Aundh', lat: 18.559, lng: 73.8078 },
  ],
};

export function cityCentre(city: City): Area {
  return AREAS[city][0]!;
}
