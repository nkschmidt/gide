import { TaskSummary, MemoryFact } from '../../../common/task-memory';
/** Field paths and codes are safe diagnostics; rejected prose and reference values are never logged. */
export interface SummaryIssue { path:string; code:'shape'|'text'|'text_length'|'references'|'source_reference'|'fact_count'|'token_budget'; actualTokens?:number; maximumTokens?:number; }
export function summaryIssues(value:TaskSummary,fields:readonly string[],allowed:ReadonlySet<string>,tokens:(text:string)=>number,maximumTokens:number,project:(value:TaskSummary)=>unknown=value=>value):SummaryIssue[] {
    const issues:SummaryIssue[]=[];
    if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).sort().join(',')!==['goal',...fields].sort().join(','))return[{path:'summary',code:'shape'}];
    const fact=(item:MemoryFact,path:string)=>{
        if(!item||typeof item!=='object'||Array.isArray(item)||Object.keys(item).sort().join(',')!=='refs,text'){issues.push({path,code:'shape'});return;}
        if(typeof item.text!=='string'||!item.text.trim())issues.push({path:path+'.text',code:'text'});
        else if(item.text.length>500)issues.push({path:path+'.text',code:'text_length'});
        if(!Array.isArray(item.refs)||item.refs.length<1||item.refs.length>6)issues.push({path:path+'.refs',code:'references'});
        else item.refs.forEach((ref,index)=>{if(typeof ref!=='string'||!allowed.has(ref))issues.push({path:`${path}.refs[${index}]`,code:'source_reference'});});
    };
    fact(value.goal,'goal');
    for(const field of fields){const items=(value as unknown as Record<string,unknown>)[field];if(!Array.isArray(items)||items.length>10){issues.push({path:field,code:'fact_count'});continue;}items.forEach((item,index)=>fact(item,`${field}[${index}]`));}
    if(!issues.length){const actualTokens=tokens(JSON.stringify(project(value)));if(actualTokens>maximumTokens)issues.push({path:'summary',code:'token_budget',actualTokens,maximumTokens});}
    return issues.slice(0,20);
}
