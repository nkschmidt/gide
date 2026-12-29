import { ToolResultSemantics } from '../core/tool-results';
/** Native adapters share process outcome decoding; runtime never interprets CLI output. */
export const nativeProcessResults:ToolResultSemantics={
    outcome(action){
        try{
            const result=JSON.parse(action.result||'');
            if(result.state==='cancelled')return{status:'cancelled'};
            return{status:result.state==='passed'&&result.exitCode===0?'succeeded':'failed'};
        }catch{return{status:'failed'};}
    }
};
