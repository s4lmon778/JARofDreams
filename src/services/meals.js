import AREAS from '../data/meal-areas.json';

// TheMealDB public test key "1": free, CORS-enabled. https://www.themealdb.com/api.php
const API = 'https://www.themealdb.com/api/json/v1/1/';

const listCache = new Map();

async function getJSON(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error('TheMealDB ' + res.status);
  return res.json();
}

/**
 * A random dish whose cuisine maps to a country that is on the globe. `prefer` picks dishes
 * it likes (e.g. ones with a known home town) about half the time, when the cuisine has any.
 */
export async function randomDish(hasCountry, exclude = new Set(), prefer = null) {
  const pool = AREAS.filter((a) => a.cca3 && hasCountry(a.cca3));
  for (let tries = 0; tries < 8; tries++) {
    const area = pool[(Math.random() * pool.length) | 0];
    let list = listCache.get(area.area);
    if (!list) {
      const json = await getJSON(`${API}filter.php?a=${encodeURIComponent(area.area)}`);
      list = json.meals || [];
      listCache.set(area.area, list);
    }
    let options = list.filter((m) => !exclude.has(m.idMeal));
    if (!options.length) continue;
    if (prefer && Math.random() < 0.5) {
      const liked = options.filter((m) => prefer(m.strMeal, area.cca3));
      if (liked.length) options = liked;
    }
    const pick = options[(Math.random() * options.length) | 0];
    const detail = (await getJSON(`${API}lookup.php?i=${pick.idMeal}`)).meals?.[0] || {};
    const ingredients = [];
    for (let i = 1; i <= 20; i++) {
      const ing = (detail['strIngredient' + i] || '').trim();
      if (ing) ingredients.push(ing);
    }
    return {
      id: pick.idMeal,
      name: pick.strMeal,
      thumb: pick.strMealThumb,
      category: detail.strCategory || '',
      ingredients,
      area: area.area,
      cca3: area.cca3,
      source: detail.strSource || detail.strYoutube || '',
    };
  }
  throw new Error('No dishes available right now');
}
