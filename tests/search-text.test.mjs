import {test} from 'node:test';import assert from 'node:assert/strict';import {matchesSearch,normalizeSearchText} from '../src/shared/search-text.js';
test('search folds simplified/traditional, Japanese variants, width and whitespace without rewriting names',()=>{
 for(const [query,text] of [['杨国福','楊國福 京都店'],['汤火','湯火功夫'],['黄金','黃金脆骨丸'],['高崎','髙﨑店'],['ＡＢＣ １２','abc12'],['京都 店','楊國福京都店']])assert.equal(matchesSearch(query,text),true,query);
 const original='楊國福 京都店';normalizeSearchText(original);assert.equal(original,'楊國福 京都店');assert.equal(matchesSearch('大阪','京都店'),false);assert.equal(matchesSearch('','任意店'),true);
});
