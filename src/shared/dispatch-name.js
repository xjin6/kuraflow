export function dispatchName(value) {
  if(typeof value!=='string'||!value.trim()||value.trim().length>120||/[\u0000-\u001f\u007f]/.test(value))throw Object.assign(new Error('本次品名须为 1～120 字，不能包含换行。'),{status:400,publicError:true});
  return value.trim();
}
