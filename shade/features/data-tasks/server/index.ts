/*
 * The background data tasks' front door (decision 0004): work on stored data done once on the worker, a batch at a
 * time, for core's releases and trusted plugins (decision 0002 point 6.1).
 */
export { DATA_TASK_HAND_BACK_MS, DATA_TASK_PAUSE_MS, DATA_TASK_RETRIES, dataTaskIds, dataTaskQueue, queueDataTasks, registerDataTask, runDataTaskBatch, unregisterDataTask, type DataTask, type DataTaskBatch, type DataTaskInput, type DataTaskJob } from './tasks.ts'
export { listDataTasks, pauseDataTask, resumeDataTask, retryDataTask } from './manage.ts'
