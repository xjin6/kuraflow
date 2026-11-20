import traditional from './search-fold-map.js';
const japaneseVariants={'髙':'高','﨑':'崎','沢':'泽','濵':'滨','浜':'滨','辺':'边','邊':'边','邉':'边','竜':'龙','龍':'龙','桜':'樱','神':'神','濱':'滨','廣':'广','辻':'辻'};
export function normalizeSearchText(value) {
  return Array.from(String(value??'').normalize('NFKC').toLocaleLowerCase(),char=>{
    const folded=japaneseVariants[char]||char;
    return traditional[folded]||folded;
  }).join('').replace(/[\s\p{P}\p{S}]+/gu,'');
}
export function matchesSearch(query,...values) {
  const terms=String(query??'').trim().split(/\s+/).map(normalizeSearchText).filter(Boolean);
  const text=values.map(normalizeSearchText);
  return terms.every(term=>text.some(value=>value.includes(term)));
}
