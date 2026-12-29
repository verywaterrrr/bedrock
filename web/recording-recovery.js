export function assertRecoveryAllowed(id,active){if(active?.id===id&&active.state!=='inactive')throw Error('Stop the current recording before recovering saved audio.');}
