import {providers} from './ai-config.mjs';

const upstreamCodes = {
  invalid_api_key: 'The provider rejected the supplied API key.',
  invalid_authentication: 'Authentication was rejected.',
  insufficient_quota: 'The account has insufficient quota. Check billing.',
  model_not_found: 'This model is unavailable to your API account.',
  rate_limit_exceeded: 'The provider rate limit was reached.',
  unsupported_parameter: 'The model rejected a request parameter.',
  invalid_json_schema: 'The selected model rejected the JSON schema.'
};

export async function providerError(response, target, operation = 'request') {
  const environment = target.credentialSource === 'environment';
  const label = environment ? 'Local AI bridge' : providers[target.provider]?.label ?? 'Provider';
  // Never include raw upstream messages: authentication errors may echo key material.
  let code;
  try {
    const reader=response.body?.getReader();
    if(reader){
      let bytes=0;
      const chunks=[];
      try{
        while(bytes<8192){
          const {value,done}=await reader.read();
          if(done)break;
          bytes+=value.length;
          if(bytes>8192)break;
          chunks.push(value);
        }
        const decoder=new TextDecoder();
        const data=JSON.parse(chunks.map(chunk=>decoder.decode(chunk,{stream:true})).join('')+decoder.decode());
        code=data.error?.code;
      }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
    }
  }catch{}
  const hints = environment ? {
    401:'The companion cannot authenticate with the provider. Check its environment and restart it.',
    403:'The companion rejected the pairing token.',
    404:'The companion or selected model is unavailable.',
    502:'The companion could not reach the provider.'
  } : {
    400:'The model rejected the request format. Choose a different compatible model or run Test & save.',
    401:'The stored API key was rejected. Replace the key in this model, then run Test & save.',
    403:'The API key or account does not have access to this model.',
    404:'The selected model is unavailable. Load available models again.',
    429:'Check API quota, usage limits and billing.',
    502:'The provider could not complete the request.'
  };
  const detail=Object.hasOwn(upstreamCodes,code)?upstreamCodes[code]:'';
  const error=Error(label+' '+operation+' failed (HTTP '+response.status+'). '+(hints[response.status]??'Check provider availability.')+(detail?' '+detail:''));
  error.status=response.status;
  return error;
}

// These errors apply to the selected account or model; repeating the remaining fixtures wastes requests.
export const stopBenchmarkAfter = error => [401,403,404,429].includes(error?.status);
