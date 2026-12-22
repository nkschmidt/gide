// Fixtures acquire resources in layers. Release inner runtimes/databases before
// deleting their outer directories; Windows correctly rejects unlinking open DBs.
const resources = new WeakMap();
function registerCleanup(context, callback) {
 let callbacks=resources.get(context);
 if(!callbacks){callbacks=[];resources.set(context,callbacks);context.after(async()=>{
  const errors=[];
  while(callbacks.length){try{await callbacks.pop()();}catch(error){errors.push(error);}}
  resources.delete(context);if(errors.length)throw new AggregateError(errors,'Fixture cleanup failed');
 });}
 callbacks.push(callback);
}
module.exports={registerCleanup};
