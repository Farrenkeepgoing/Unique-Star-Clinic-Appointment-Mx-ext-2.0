import React from 'react';
import { ViewTab, UserRole } from '../types';
import { PortalMode, isDedicatedPatientApp, isPublicPatientUrlMode } from '../utils/portalSecurity';
import { Plus, User, Shield, Stethoscope, UserCircle, FileSpreadsheet, Lock, LogOut, Star } from 'lucide-react';

interface HeaderProps {
  activeTab: ViewTab;
  onTabChange: (tab: ViewTab) => void;
  onOpenBooking: () => void;
  onOpenGoogleSheets?: () => void;
  isGoogleSheetsConnected?: boolean;
  pendingSheetSyncCount?: number;
  pendingRequestsCount?: number;
  currentRole: UserRole;
  onRoleChange: (role: UserRole) => void;
  waitingListCount: number;
  portalMode: PortalMode;
  isResidentLocked?: boolean;
  onOpenStaffLogin?: () => void;
  onLockStaffSession?: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  activeTab,
  onTabChange,
  onOpenBooking,
  onOpenGoogleSheets,
  isGoogleSheetsConnected,
  pendingSheetSyncCount = 0,
  pendingRequestsCount = 0,
  currentRole,
  onRoleChange,
  waitingListCount,
  portalMode,
  isResidentLocked = false,
  onOpenStaffLogin,
  onLockStaffSession,
}) => {
  return (
    <header className="sticky top-0 z-30 bg-white border-b border-slate-200">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between gap-2 sm:gap-3 xl:gap-6 h-14 sm:h-16">
          {/* Zone 1: Brand Wordmark (Role badge cancelled as requested) */}
          <div className="flex items-center gap-3 shrink-0">
            <span className="inline-flex items-center gap-1.5 text-base sm:text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap">
              <span>Unique</span>
              <Star className="w-4 h-4 text-amber-500 fill-amber-400 shrink-0" aria-hidden="true" />
              <span>Clinics</span>
            </span>
          </div>

          {/* Zone 2: Navigation Links (dynamically scoped by User Role) */}
          <nav className="hidden lg:flex items-center gap-3.5 xl:gap-5 text-sm font-medium text-slate-600">
            {currentRole === 'anonymous_patient' && (
              <button
                onClick={() => onTabChange('slots')}
                className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 pb-1 border-b-2 border-teal-600 text-slate-900 font-semibold"
              >
                Live Slot Booking Portal
              </button>
            )}

            {currentRole === 'resident_worker' && (
              <>
                <button
                  onClick={() => onTabChange('therapists')}
                  className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 pb-1 border-b-2 border-teal-600 text-slate-900 font-semibold"
                >
                  My Therapist Slot Workspace
                </button>
              </>
            )}

            {currentRole === 'admin' && (
              <>
                <button
                  onClick={() => onTabChange('appointments')}
                  className={`hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 pb-1 border-b-2 flex items-center gap-1.5 ${
                    activeTab === 'appointments'
                      ? 'border-teal-600 text-slate-900 font-semibold'
                      : 'border-transparent'
                  }`}
                >
                  <span>Appointments</span>
                  {pendingRequestsCount > 0 && (
                    <span className="px-1.5 py-0.2 text-[10px] font-bold bg-amber-500 text-white rounded-full tabular-nums shadow-xs animate-pulse">
                      {pendingRequestsCount}
                    </span>
                  )}
                </button>
                <button
                  onClick={() => onTabChange('calendar')}
                  className={`hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 pb-1 border-b-2 ${
                    activeTab === 'calendar'
                      ? 'border-teal-600 text-slate-900 font-semibold'
                      : 'border-transparent'
                  }`}
                >
                  Calendar & Schedule
                </button>
                <button
                  onClick={() => onTabChange('slots')}
                  className={`hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 pb-1 border-b-2 ${
                    activeTab === 'slots'
                      ? 'border-teal-600 text-slate-900 font-semibold'
                      : 'border-transparent'
                  }`}
                >
                  Slot Availability
                </button>
                <button
                  onClick={() => onTabChange('patients')}
                  className={`hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 pb-1 border-b-2 ${
                    activeTab === 'patients'
                      ? 'border-teal-600 text-slate-900 font-semibold'
                      : 'border-transparent'
                  }`}
                >
                  Patient Profiles
                </button>
                <button
                  onClick={() => onTabChange('waiting_list')}
                  className={`hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 pb-1 border-b-2 relative ${
                    activeTab === 'waiting_list'
                      ? 'border-teal-600 text-slate-900 font-semibold'
                      : 'border-transparent'
                  }`}
                >
                  Waiting List
                  {waitingListCount > 0 && (
                    <span className="ml-1.5 px-1.5 py-0.2 text-[10px] font-bold bg-amber-100 text-amber-800 rounded-full tabular-nums border border-amber-300">
                      {waitingListCount}
                    </span>
                  )}
                </button>
                <button
                  onClick={() => onTabChange('therapists')}
                  className={`hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 pb-1 border-b-2 ${
                    activeTab === 'therapists'
                      ? 'border-teal-600 text-slate-900 font-semibold'
                      : 'border-transparent'
                  }`}
                >
                  Therapists
                </button>
              </>
            )}
          </nav>

          {/* Zone 3: Actions for Patient vs Internal Staff */}
          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            {portalMode === 'patient' ? (
              <>
                <span className="text-emerald-800 bg-emerald-50 px-2 sm:px-2.5 py-1 rounded-md border border-emerald-200 font-medium flex items-center gap-1.5 text-[11px] sm:text-xs whitespace-nowrap shrink-0">
                  <span className="w-2 h-2 rounded-full bg-emerald-600 shrink-0"></span>
                  <span>self-booking portal</span>
                </span>
                {!isDedicatedPatientApp() && !isPublicPatientUrlMode() && (
                  <button
                    type="button"
                    onClick={onOpenStaffLogin}
                    className="inline-flex items-center gap-1.5 px-2 sm:px-3 py-1.5 text-xs font-semibold text-slate-600 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors shadow-2xs shrink-0"
                    title="Switch to Admin & Resident Portal"
                  >
                    <Lock className="w-3.5 h-3.5 text-slate-500" />
                    <span className="hidden sm:inline">Staff Access</span>
                  </button>
                )}
              </>
            ) : (
              <>
                {/* Google Sheets Integration Launcher */}
                {onOpenGoogleSheets && (
                  <button
                    type="button"
                    onClick={onOpenGoogleSheets}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border transition-all ${
                      isGoogleSheetsConnected && pendingSheetSyncCount > 0
                        ? 'bg-emerald-800 text-white border-emerald-900 hover:bg-emerald-900 shadow-2xs'
                        : isGoogleSheetsConnected
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-300 hover:bg-emerald-100/70 shadow-2xs'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50 shadow-2xs'
                    }`}
                    title={
                      isGoogleSheetsConnected && pendingSheetSyncCount > 0
                        ? `${pendingSheetSyncCount} new appointment(s) detected — tap to review and sync to your Google Sheet`
                        : 'Google Sheets Auto-Detect: detect new appointments for manual sync to your Google Sheet'
                    }
                  >
                    <FileSpreadsheet
                      className={`w-3.5 h-3.5 ${
                        isGoogleSheetsConnected && pendingSheetSyncCount > 0
                          ? 'text-emerald-100'
                          : isGoogleSheetsConnected
                          ? 'text-emerald-700'
                          : 'text-slate-500'
                      }`}
                    />
                    <span>
                      {isGoogleSheetsConnected && pendingSheetSyncCount > 0
                        ? `Sync (${pendingSheetSyncCount})`
                        : isGoogleSheetsConnected
                        ? 'Google Sheets'
                        : 'Sync Sheets'}
                    </span>
                  </button>
                )}

                {/* Interactive User Role Switcher for Staff (hidden on resident-specific links) */}
                {!isResidentLocked && (
                  <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg border border-slate-200 text-xs">
                    <span className="text-[11px] font-semibold text-slate-500 pl-1 hidden sm:inline">Role:</span>
                    <button
                      type="button"
                      onClick={() => onRoleChange('admin')}
                      className={`px-2.5 py-1 rounded-md transition-all font-semibold ${
                        currentRole === 'admin'
                          ? 'bg-white text-slate-900 shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                      title="Full Admin access to all clinical interfaces"
                    >
                      Admin
                    </button>
                    <button
                      type="button"
                      onClick={() => onRoleChange('resident_worker')}
                      className={`px-2.5 py-1 rounded-md transition-all font-semibold ${
                        currentRole === 'resident_worker'
                          ? 'bg-white text-blue-900 shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                      title="Resident Clinician view: manage own slots & patients only"
                    >
                      Resident Worker
                    </button>
                  </div>
                )}

                {/* Switch to Patient Portal Preview */}
                {!isResidentLocked && onLockStaffSession && (
                  <button
                    type="button"
                    onClick={onLockStaffSession}
                    className="p-1.5 text-slate-500 hover:text-teal-700 hover:bg-teal-50 border border-slate-200 rounded-lg transition-colors"
                    title="Switch to Patient Self-Booking Portal view"
                  >
                    <LogOut className="w-4 h-4" />
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </header>
  );
};
