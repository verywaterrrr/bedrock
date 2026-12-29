export function recordingLimitSeconds(value){const minutes=value===''||value==null?80:Number(value);if(!Number.isInteger(minutes)||minutes<1||minutes>1440)throw Error('Choose a recording duration from 1 to 1440 minutes');return minutes*60;}
export function recordingElapsed(started,now,pausedMs=0,pausedAt=0){return Math.max(0,Math.floor(((pausedAt||now)-started-pausedMs)/1000));}
