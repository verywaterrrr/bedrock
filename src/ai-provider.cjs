// Only the desktop main process and local service receive credentials.
const presets = {
  off: {label: 'Local only'},
  codex: {label: 'Codex CLI'},
  deepseek: {label: 'DeepSeek', url: 'https://api.deepseek.com', model: 'deepseek-flash'},
  openai: {label: 'OpenAI', url: 'https://api.openai.com/v1'},
  compatible: {label: 'Chat Completions'},
  dify: {label: 'Dify', url: 'https://api.dify.ai/v1'},
  gateway: {label: 'Dify gateway'}
};

function validate(input) {
  const {provider,model='',url='',key=''} = input;
  if (!Object.hasOwn(presets,provider)) throw Error('Unknown AI provider');
  for (const value of [model,url,key]) {
    if (typeof value !== 'string' || value.length > 4096 || /[\r\n\0]/.test(value)) throw Error('Invalid provider settings');
  }
  if (provider === 'off') return {provider};
  if (provider === 'codex') return {provider,model:model.trim()};
  const preset=presets[provider];
  const endpoint = (provider==='compatible'||provider==='dify'||provider==='gateway') && url.trim() || preset.url;
  let base;
  try { base=new URL(endpoint); } catch { throw Error('Enter a valid API base URL'); }
  const local=['localhost','127.0.0.1','[::1]'].includes(base.hostname);
  if ((base.protocol!=='https:' && !(local&&base.protocol==='http:'&&provider!=='gateway')) ||
      base.username || base.password || base.search || base.hash) throw Error('Use HTTPS or a loopback HTTP URL without credentials, query or fragment');
  const config={provider,url:base.href.replace(/\/+$/,'')};
  if (provider==='gateway') return config;
  if (!key.trim() && !(local && provider==='compatible')) throw Error('Enter an API key');
  config.key=key.trim();
  if (provider!=='dify') {
    config.model=model.trim()||preset.model;
    if (!config.model) throw Error('Enter a model ID supported by your provider');
  }
  return config;
}

function fromEnv(env) {
  const provider=env.BEDROCK_AI_PROVIDER || (env.BEDROCK_GATEWAY_URL?'gateway':env.BEDROCK_DIFY_KEY?'dify':'off');
  const url=provider==='gateway'?env.BEDROCK_GATEWAY_URL:provider==='dify'?env.BEDROCK_DIFY_URL:env.BEDROCK_AI_URL;
  return validate({provider,url,model:env.BEDROCK_AI_MODEL,key:provider==='dify'?env.BEDROCK_DIFY_KEY:env.BEDROCK_AI_KEY});
}
function describe({provider,model,url}) {
  return {provider,model:model||'',url:url||'',displayName:[presets[provider].label,model].filter(Boolean).join(' · ')};
}
module.exports={validate,fromEnv,describe};
