export const HERO_IMAGE = '/images/hero-feast.jpg';

const CUISINE_IMAGE_MAP: Record<string, string> = {
  biryani: '/images/biryani.jpg',
  'north indian': '/images/north-indian.jpg',
  'south indian': '/images/south-indian.jpg',
  chinese: '/images/chinese.jpg',
  'street food': '/images/street-food.jpg',
  seafood: '/images/seafood.jpg',
  healthy: '/images/healthy.jpg',
  desserts: '/images/desserts.jpg',
};

export function getCuisineImage(cuisine?: string): string {
  if (!cuisine) return '/images/north-indian.jpg';
  const key = cuisine.trim().toLowerCase();
  return CUISINE_IMAGE_MAP[key] || '/images/north-indian.jpg';
}

export function getDishImage(dishName: string, cuisine?: string): string {
  const n = dishName.toLowerCase();

  // Exact dish matches (local high-res images)
  if (n.includes('idli')) return '/images/idli-sambar.jpg';
  if (n.includes('medu vada') || n.includes('vada')) return '/images/medu-vada.jpg';
  if (n.includes('dosa')) return '/images/south-indian.jpg';
  if (n.includes('rasmalai')) return '/images/rasmalai.jpg';
  if (n.includes('brownie')) return '/images/chocolate-brownie.jpg';
  if (n.includes('custard')) return '/images/fruit-custard.jpg';
  if (n.includes('chikki') || n.includes('chakki')) return '/images/peanut-chikki.jpg';
  if (n.includes('gulab')) return '/images/desserts.jpg';

  if (n.includes('paratha')) return '/images/aloo-paratha.jpg';
  if (n.includes('kathi') || n.includes('roll')) return '/images/chicken-kathi-roll.jpg';
  if (n.includes('chilli paneer')) return '/images/chilli-paneer.jpg';
  if (n.includes('dabeli')) return '/images/dabeli.jpg';
  if (n.includes('dal makhani') || n.includes('dal')) return '/images/dal-makhani.jpg';
  if (n.includes('chole')) return '/images/chole-bhature.jpg';
  if (n.includes('fried rice') || n.includes('schezwan')) return '/images/fried-rice.jpg';
  if (n.includes('noodle') || n.includes('hakka')) return '/images/hakka-noodles.jpg';
  if (n.includes('kung pao')) return '/images/kung-pao-chicken.jpg';
  if (n.includes('rogan') || n.includes('mutton')) return '/images/mutton-rogan-josh.jpg';
  if (n.includes('chettinad')) return '/images/chicken-chettinad.jpg';

  if (n.includes('biryani')) return '/images/biryani.jpg';
  if (n.includes('manchurian')) return '/images/chinese.jpg';
  if (n.includes('puri') || n.includes('pav') || n.includes('chaat')) {
    return '/images/street-food.jpg';
  }
  if (n.includes('prawn') || n.includes('fish') || n.includes('crab')) {
    return '/images/seafood.jpg';
  }
  if (
    n.includes('salad') ||
    n.includes('quinoa') ||
    n.includes('khichdi') ||
    n.includes('grilled chicken bowl') ||
    n.includes('upma')
  ) {
    return '/images/healthy.jpg';
  }
  if (
    n.includes('paneer') ||
    n.includes('butter chicken') ||
    n.includes('jeera') ||
    n.includes('lemon rice') ||
    n.includes('thali')
  ) {
    return '/images/north-indian.jpg';
  }
  return getCuisineImage(cuisine);
}
