// Synthetic business records for deterministic model tests. No customer data,
// access codes, account credentials, source documents or real contact details.
export const materialProducts = [
  {id:'fixture-box',name:'合成箱装商品',category:'冷冻品',unit:'箱',spec:'测试包装',basePrice:100,stock:null,icon:'📦'},
  {id:'fixture-half-kg',name:'合成半公斤商品',category:'常温品',unit:'500g',spec:'测试500g包装',basePrice:80,stock:null,icon:'📦'},
];
export const materialStores = [
  {id:'s-kobe',name:'合成门店甲',city:'测试城市甲',address:'测试地址甲'},
  {id:'fixture-store-b',name:'合成门店乙',city:'测试城市乙',address:'测试地址乙'},
  {id:'fixture-store-c',name:'合成门店丙',city:'测试城市丙',address:'测试地址丙'},
];
export const materialPrices = Object.fromEntries(materialStores.map(store=>[store.id,
  Object.fromEntries(materialProducts.map(product=>[product.id,product.basePrice])),
]));
export const materialQuoteMeta = Object.fromEntries(materialStores.map(store=>[store.id,
  Object.fromEntries(materialProducts.map(product=>[product.id,{taxBasis:'unspecified',taxRate:null,source:'synthetic-fixture',kind:'reference'}])),
]));
export const materialDocuments = [{
  id:'fixture-document',storeId:'s-kobe',title:'合成历史单据',customer:'合成门店甲',
  type:'customer_outbound_delivery_note',date:'2026-10-05',
  lines:[{productId:'fixture-box',qty:1,unit:'箱',price:100}],totals:{total:100},
}];
export const exampleOrderLines = [{productId:'fixture-box',qty:2},{productId:'fixture-half-kg',qty:1}];
export const company = {name:'合成测试厨房'};
export const materialSummary = {salesCount:2,costCount:0,costConflicts:[],rules:[],sourceFiles:[]};
export const materialCosts = [];
export const procurementAttachment = [];
export const businessCategories = ['冷冻品','常温品','蔬菜品','饮品','干调类','代买品','其他食材'];
