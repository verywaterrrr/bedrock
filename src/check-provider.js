import {execFile} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {promisify} from 'node:util';
import settings from './ai-provider.cjs';
import {DirectAI} from './direct-ai.js';
import {DifyClient} from './dify-client.js';

export async function checkProvider(input) {
  const config = settings.validate(input);
  if (config.provider === 'codex') {
    try {
      await promisify(execFile)(process.env.BEDROCK_CODEX_BIN || 'codex', ['login','status'], {
        timeout: 10000, windowsHide: true
      });
      return 'Codex is installed and signed in. Model access has not been tested.';
    } catch (error) {
      throw Error(error.code === 'ENOENT'
        ? 'Codex CLI was not found. Install it or set BEDROCK_CODEX_BIN and restart Bedrock.'
        : 'Check your Codex installation and run codex login in a terminal.');
    }
  }
  if (config.provider === 'off' || config.provider === 'gateway') throw Error('Choose a direct provider.');
  const client = config.provider === 'dify'
    ? new DifyClient({baseURL: config.url,apiKey: config.key,user: randomUUID(),allowInsecureLocalhost:true})
    : new DirectAI(config);
  try {
    const reply = await client.chat({query:'Reply with OK.',signal:AbortSignal.timeout(30000)});
    if (!reply.text?.trim()) throw Error('Empty reply');
    return 'Received a reply. Save this connection to use it.';
  } catch (error) {
    if (error.name === 'TimeoutError') throw Error('No reply within 30 seconds. Check whether the model is running.');
    const status = error.message.match(/HTTP (\d{3})/)?.[1];
    if (['401','403'].includes(status)) throw Error('Access denied. Check your key and model permissions.');
    if (status === '429') throw Error('Request limit reached. Check your quota or try again later.');
    throw Error('No usable reply'+(status?' (HTTP '+status+')':'')+'. Check the server URL, model and API format.');
  }
}
