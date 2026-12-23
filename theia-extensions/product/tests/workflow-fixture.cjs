const {WorkflowEngine}=require('../lib/node/harness/core/workflow-engine');
const {ChangeSetArtifacts}=require('../lib/node/harness/modules/changeset-artifacts');
exports.workflowEngine=(store,definitions,tools,observers=[])=>new WorkflowEngine(store,definitions,tools,observers,new ChangeSetArtifacts());
