// The status part's front door (decision 0003): the System status page's collector (decision 0018 point 11.8).
export { getSystemStatus, type SystemStatusOptions } from './status.ts'
// The maintenance switch (RS9f): it moved from settings to operations; the gate stays in the kernel (kernel/maintenance.ts).
export { getMaintenance, refreshMaintenance, setMaintenanceMode, switchMaintenanceAsSystem } from './maintenance.ts'
