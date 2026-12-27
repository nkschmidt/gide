import { OggOpusDecoder } from 'ogg-opus-decoder';
import { SpeechService } from '../../common/speech-service';
import { randomUUID } from 'crypto';
export interface ConversationAudioDecoder { decode(data:Uint8Array,mime:string,signal:AbortSignal):Promise<Float32Array>; }
export interface ConversationVoiceInput { transcribe(data:Uint8Array,mime:string,signal:AbortSignal):Promise<string>; }
/** Packaged WASM decoder; no shell, downloaded executables or remote transcription. */
export class OggVoiceDecoder implements ConversationAudioDecoder {
    async decode(data:Uint8Array,mime:string,signal:AbortSignal):Promise<Float32Array>{
        signal.throwIfAborted();if(!['audio/ogg','audio/opus','application/ogg'].includes(mime)||data.length>4*1024*1024)throw Error('Use an Ogg/Opus voice message of up to two minutes.');
        const bytes=Buffer.from(data.buffer,data.byteOffset,data.byteLength);let offset=0,serial:number|undefined,frames=0,head=false;
        while(offset<bytes.length){if(offset+27>bytes.length||bytes.toString('ascii',offset,offset+4)!=='OggS'||bytes[offset+4]!==0)throw Error('Invalid Ogg voice file.');const segments=bytes[offset+26];if(offset+27+segments>bytes.length)throw Error('Invalid Ogg voice page.');let size=0;for(let i=0;i<segments;i++)size+=bytes[offset+27+i];const body=offset+27+segments;if(body+size>bytes.length)throw Error('Incomplete Ogg voice page.');const current=bytes.readUInt32LE(offset+14);if(serial!==undefined&&serial!==current)throw Error('Chained voice streams are not supported.');serial=current;const granule=bytes.readBigUInt64LE(offset+6);if(granule!==BigInt('18446744073709551615')){if(granule>BigInt(48000*120))throw Error('Voice message exceeds two minutes.');frames=Math.max(frames,Number(granule));}if(!head){if(size<19||bytes.toString('ascii',body,body+8)!=='OpusHead'||bytes[body+9]<1||bytes[body+9]>2)throw Error('Use a mono or stereo Opus voice message.');head=true;}offset=body+size;}
        if(!head||!frames)throw Error('Voice message has no audio.');const decoder=new OggOpusDecoder();
        try{await decoder.ready;const pieces:Float32Array[]=[];let samples=0;
            const collect=(decoded:Awaited<ReturnType<OggOpusDecoder['flush']>>)=>{
                signal.throwIfAborted();if(decoded.errors.length||decoded.sampleRate!==48000||decoded.channelData.length>2||samples+decoded.samplesDecoded>48000*120)throw Error('Could not decode the complete voice message within two minutes.');
                if(!decoded.samplesDecoded)return;
                if(!decoded.channelData.length||decoded.channelData.some(channel=>channel.length!==decoded.samplesDecoded))throw Error('Invalid decoded speech channels.');
                const mono=new Float32Array(decoded.samplesDecoded);for(let i=0;i<mono.length;i++){for(const channel of decoded.channelData)mono[i]+=channel[i]/decoded.channelData.length;if(!Number.isFinite(mono[i]))throw Error('Invalid decoded speech sample.');}
                samples+=mono.length;pieces.push(mono);
            };
            // Bound decoded output incrementally, even if an untrusted Ogg granule understates its duration.
            for(let start=0;start<data.length;start+=8192){signal.throwIfAborted();collect(await decoder.decode(data.subarray(start,start+8192)));}
            collect(await decoder.flush());if(!samples)throw Error('Voice message has no audio.');
            const mono=new Float32Array(samples);let start=0;for(const piece of pieces){mono.set(piece,start);start+=piece.length;}

            // Low-pass filtering before 48 kHz -> 16 kHz conversion, preserving mono speech.
            const length=Math.floor(samples/3),result=new Float32Array(length),taps=25,coefficients:number[]=[];let total=0;
            for(let k=0;k<taps;k++){const x=k-(taps-1)/2,c=x===0? .3:Math.sin(Math.PI*.3*x)/(Math.PI*x),window=.54-.46*Math.cos(2*Math.PI*k/(taps-1));coefficients.push(c*window);total+=c*window;}
            for(let i=0;i<length;i++){if(i%16000===0)signal.throwIfAborted();let sum=0;for(let k=0;k<taps;k++){const index=i*3+k-(taps-1)/2;if(index>=0&&index<samples)sum+=mono[index]*coefficients[k];}result[i]=sum/total;if(!Number.isFinite(result[i]))throw Error('Invalid decoded speech sample.');}return result;
        }finally{decoder.free();}
    }
}
export class LocalConversationVoice implements ConversationVoiceInput {
    constructor(private readonly speech:Pick<SpeechService,'recognize'|'cancelRecognition'>,private readonly decoder:ConversationAudioDecoder=new OggVoiceDecoder()){}
    async transcribe(data:Uint8Array,mime:string,signal:AbortSignal):Promise<string>{const audio=await this.decoder.decode(data,mime,signal);if(!audio.length||audio.length>16000*120)throw Error('Voice message is empty or too long.');let text='';
        for(let offset=0;offset<audio.length;offset+=16000*19){signal.throwIfAborted();const id=randomUUID(),chunk=audio.subarray(offset,Math.min(audio.length,offset+16000*20));const abort=()=>{void this.speech.cancelRecognition(id);};signal.addEventListener('abort',abort,{once:true});try{const result=await this.speech.recognize(id,Buffer.from(chunk.buffer,chunk.byteOffset,chunk.byteLength).toString('base64'));signal.throwIfAborted();const words=result.text.trim().split(/\s+/),previous=text.trim().split(/\s+/);let overlap=0;if(offset)for(let count=1;count<=Math.min(15,words.length,previous.length);count++)if(previous.slice(-count).join(' ').toLowerCase()===words.slice(0,count).join(' ').toLowerCase())overlap=count;text=(text+' '+words.slice(overlap).join(' ')).trim();}finally{signal.removeEventListener('abort',abort);}if(offset+chunk.length>=audio.length)break;}
        if(!text)throw Error('No speech was recognized. Please record the message again.');if(text.length>32000)throw Error('The transcript is too long for one message.');return text;
    }
}
