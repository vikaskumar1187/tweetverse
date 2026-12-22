import {extensionApi} from './webextension.mjs';
import {accountHandle, postLink} from './catalog.mjs';

// Runs inside an X tab. Match the signed-in account and the exact source before any click.
export function inspectXAction({kind,handle,id,owner,desired,phase}){
  const path=location.pathname.toLowerCase().replace(/\/$/,'');
  const expected=kind==='bookmark'?'/'+handle+'/status/'+id:'/'+handle;
  const profile=document.querySelector('[data-testid="AppTabBar_Profile_Link"]');
  const signedIn=profile?.pathname?.match(/^\/([a-z0-9_]{1,15})\/?$/i)?.[1]?.toLowerCase();
  if(/^\/(?:login|i\/flow\/(?:login|signup))(?:\/|$)/i.test(path))return {state:'sign-in'};
  if(path!==expected)return {state:'wrong-page'};
  if(!signedIn)return {state:'pending'};
  if(signedIn!==owner)return {state:'wrong-account'};
  let on,off;
  if(kind==='bookmark'){
    const selector='[data-testid="tweet"], [role="article"][data-href], article';
    const roots=[...document.querySelectorAll(selector)].filter(article=>{
      const href=article.getAttribute('data-href')?.toLowerCase();
      if(href===expected)return true;
      const time=[...article.querySelectorAll('time')].find(node=>node.closest(selector)===article);
      return time?.closest('a[href]')?.pathname?.toLowerCase().replace(/\/$/,'')===expected;
    });
    if(roots.length!==1)return {state:'pending'};
    const owned=selectorValue=>[...roots[0].querySelectorAll(selectorValue)].filter(node=>node.closest(selector)===roots[0]);
    on=owned('[data-testid="removeBookmark"]');
    off=owned('[data-testid="bookmark"]');
  }else{
    const profileButtons=selector=>[...document.querySelectorAll(selector)].filter(node=>!node.closest('article,[data-testid="tweet"],[data-testid="UserCell"]'));
    on=profileButtons('[data-testid$="-unfollow"]');
    off=profileButtons('[data-testid$="-follow"]');
  }
  // X may ask for an unfollow confirmation. Never confirm an unrelated dialog.
  if(kind==='following'&&!desired&&phase==='confirm'){
    const dialogs=[...document.querySelectorAll('[role="dialog"]')];
    const dialog=dialogs.find(node=>node.textContent?.toLowerCase().match(/@[a-z0-9_]{1,15}/g)?.includes('@'+handle));
    const confirm=dialog?.querySelector('[data-testid="confirmationSheetConfirm"]');
    if(confirm&&/unfollow/i.test(confirm.textContent??'')){
      confirm.click();
      return {state:'clicked'};
    }
  }
  if((on.length===1&&off.length===0)||(off.length===1&&on.length===0)){
    const current=on.length===1;
    if(current===desired)return {state:'done'};
    if(phase==='click'){
      const button=(current?on:off)[0];
      if(button.disabled||button.getAttribute('aria-disabled')==='true')return {state:'pending'};
      button.click();
      return {state:'clicked'};
    }
    return {state:'ready'};
  }
  return {state:'pending'};
}

async function poll(inspect,phase,timeout){
  const end=Date.now()+timeout;
  let result;
  do{
    try{result=await inspect(phase);}catch{result={state:'pending'};}
    if(['done','clicked','wrong-account','sign-in','wrong-page'].includes(result?.state)||(phase==='inspect'&&result?.state==='ready'))return result.state;
    if(Date.now()<end)await new Promise(resolve=>setTimeout(resolve,400));
  }while(Date.now()<end);
  return 'pending';
}

export async function updateXAccount({kind,handle,id,owner,desired},api=extensionApi()){
  handle=accountHandle(handle??'');
  owner=accountHandle(owner??'');
  if(!handle||!owner||!['bookmark','following'].includes(kind)||typeof desired!=='boolean'||kind==='bookmark'&&!/^\d+$/.test(id??''))throw Error('Select a valid X account and item first.');
  const url=kind==='bookmark'?postLink('https://x.com/'+handle+'/status/'+id).url:'https://x.com/'+handle;
  const [origin]=await api.tabs.query({active:true,currentWindow:true});
  const worker=await api.tabs.create({url,active:false});
  const inspect=async phase=>{
    const [frame]=await api.scripting.executeScript({target:{tabId:worker.id},func:inspectXAction,args:[{kind,handle,id,owner,desired,phase}]});
    return frame?.result;
  };
  const assertState=state=>{
    if(state==='wrong-account')throw Error('The X account changed. Reconnect X before making changes.');
    if(state==='sign-in')throw Error('Sign in to X, then try again.');
    if(state==='wrong-page')throw Error('X redirected away from the selected item. No change was confirmed.');
  };
  try{
    let state=await poll(inspect,'inspect',6500);
    if(state==='pending'){
      await api.tabs.update(worker.id,{active:true});
      state=await poll(inspect,'inspect',15000);
    }
    assertState(state);
    if(state==='done')return {changed:false,verified:true};
    if(state!=='ready')throw Error('X did not show a unique matching action. Open the item on X to manage it manually.');
    // Click once. A timeout after clicking is ambiguous; do not retry the toggle.
    state=(await inspect('click'))?.state;
    assertState(state);
    if(state!=='clicked'&&state!=='done')throw Error('The X action could not be confirmed.');
    if(kind==='following'&&!desired&&state==='clicked'){
      state=await poll(inspect,'confirm',5000);
      assertState(state);
    }
    state=await poll(inspect,'verify',12000);
    assertState(state);
    if(state!=='done')throw Error('X did not confirm the change. Check the item on X before retrying.');
    // Verify after reloading so an optimistic client-side state is insufficient.
    await api.tabs.reload(worker.id);
    await new Promise(resolve=>setTimeout(resolve,500));
    state=await poll(inspect,'verify',15000);
    assertState(state);
    if(state!=='done')throw Error('X did not verify the saved change after reload. Check the item on X.');
    return {changed:true,verified:true};
  }finally{
    const current=await api.tabs.get(worker.id).catch(()=>null);
    if(current?.active&&origin?.id!==undefined)await api.tabs.update(origin.id,{active:true}).catch(()=>{});
    await api.tabs.remove(worker.id).catch(()=>{});
  }
}
