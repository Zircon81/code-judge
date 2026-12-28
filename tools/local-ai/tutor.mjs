import {infer} from '../../server/ai-engine.js';
const kind=process.argv.includes('coder')?'coder':'assistant';
const [status,result]=await infer(kind,{prompt:'用简短中文解释二分查找的边界错误。',maxTokens:160});
console.log(result.model||'',result.answer||result.error);
process.exit(status===200?0:1);
