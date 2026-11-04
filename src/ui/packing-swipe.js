export function installPackingSwipe(root=document) {
  let gesture=null,suppress=null;
  const close=row=>{row.classList.remove('is-open');const button=row.querySelector('.packing-shortage-action');if(button){button.tabIndex=-1;button.setAttribute('aria-hidden','true');}};
  const closeAll=except=>root.querySelectorAll('.packing-swipe-row.is-open').forEach(row=>{if(row!==except)close(row);});
  root.addEventListener('pointerdown',event=>{
    const row=event.target.closest?.('[data-packing-swipe]');closeAll(row);
    if(!row||!['touch','pen','mouse'].includes(event.pointerType)||!globalThis.matchMedia?.('(max-width: 600px)').matches||event.target.closest('button,input,textarea,select'))return;
    gesture={row,x:event.clientX,y:event.clientY,id:event.pointerId,horizontal:false};
  });
  root.addEventListener('pointermove',event=>{
    if(!gesture||gesture.id!==event.pointerId)return;
    const dx=event.clientX-gesture.x,dy=event.clientY-gesture.y;
    if(!gesture.horizontal&&Math.abs(dy)>12&&Math.abs(dy)>Math.abs(dx)){gesture=null;return;}
    if(Math.abs(dx)>12&&Math.abs(dx)>Math.abs(dy)*1.4){gesture.horizontal=true;if(event.cancelable)event.preventDefault();}
  },{passive:false});
  root.addEventListener('pointerup',event=>{
    if(!gesture||gesture.id!==event.pointerId)return;
    const {row,x,y,horizontal}=gesture;gesture=null;
    if(!horizontal||!row.isConnected)return;
    const dx=event.clientX-x,dy=event.clientY-y;
    if(Math.abs(dx)<36||Math.abs(dx)<Math.abs(dy)*1.4)return;
    suppress={row,until:Date.now()+400};
    if(dx>0){close(row);return;}
    closeAll(row);row.classList.add('is-open');const button=row.querySelector('.packing-shortage-action');
    if(button){button.tabIndex=0;button.setAttribute('aria-hidden','false');}
  });
  root.addEventListener('pointercancel',()=>{gesture=null;});
  root.addEventListener('click',event=>{
    if(suppress&&Date.now()<suppress.until&&suppress.row.contains(event.target)&&event.target.closest('.order-line')){event.preventDefault();event.stopImmediatePropagation();suppress=null;}
  },true);
  root.addEventListener('keydown',event=>{if(event.key==='Escape')closeAll();});
}
