import {element as el} from './catalog.mjs';
import {providerLabel,targetOrigin} from './ai-config.mjs';
import {runtimeModelId} from './ai-runtime-models.mjs';

// The existing select owns the selection and the busy state for each workflow.
export function moreModels(menu,choices){
  const panel=el('details','','more-models');
  const search=el('input');
  search.type='search';
  search.placeholder='Search providers and models';
  search.setAttribute('aria-label',search.placeholder);
  const list=el('div','','model-results');
  const summary=el('summary','More models');
  panel.append(summary,search,list,el('small','This selection applies here. Change the default or refresh a model list in AI Providers.','muted'));
  function render(){
    const current=choices.find(option=>runtimeModelId(option.target)===menu.value)?.target;
    const groups=new Map();
    const query=search.value.trim().toLowerCase();
    for(const {target,source} of choices){
      const label=providerLabel(target);
      if(![label,target.model,target.displayName].join(' ').toLowerCase().includes(query))continue;
      const same=current && target.provider===current.provider && targetOrigin(target)===targetOrigin(current);
      const group=(same?'Current provider · ':'')+label;
      if(!groups.has(group))groups.set(group,[]);
      const pick=el('button',target.model+(source.displayName===target.model?'':' · '+source.displayName),'secondary');
      pick.type='button';
      pick.setAttribute('aria-pressed',String(runtimeModelId(target)===menu.value));
      pick.addEventListener('click',()=>{
        if(menu.disabled)return;
        menu.value=runtimeModelId(target);
        menu.dispatchEvent(new Event('change',{bubbles:true}));
        panel.open=false;
        search.value='';
        menu.focus();
      });
      groups.get(group).push(pick);
    }
    list.replaceChildren();
    for(const [group,buttons] of [...groups].sort(([a],[b])=>Number(b.startsWith('Current provider'))-Number(a.startsWith('Current provider')))){
      list.append(el('strong',group),...buttons);
    }
    if(!groups.size)list.append(el('p','No matches. Load models in AI Providers first.'));
  }
  panel.addEventListener('toggle',()=>{if(panel.open){render();search.focus();}});
  search.addEventListener('input',render);
  menu.addEventListener('change',()=>{if(panel.open)render();});
  return panel;
}
