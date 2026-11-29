import React, { useState, useMemo } from 'react';
import { Patient, Appointment, Therapist } from '../types';
import { savePatient, updatePatient } from '../utils/storage';
import { formatTimeDisplay } from '../utils/slots';
import {
  Search,
  Plus,
  User,
  Phone,
  Mail,
  MapPin,
  Calendar,
  FileText,
  Clock,
  Edit2,
  X,
  AlertCircle,
  ExternalLink,
} from 'lucide-react';

interface PatientManagementProps {
  patients: Patient[];
  appointments: Appointment[];
  therapists: Therapist[];
  onBookForPatient: (patientId: string) => void;
  onSelectAppointment: (appointment: Appointment) => void;
}

export const PatientManagement: React.FC<PatientManagementProps> = ({
  patients,
  appointments,
  therapists,
  onBookForPatient,
  onSelectAppointment,
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedPatientId, setSelectedPatientId] = useState<string | null>(patients[0]?.id || null);

  // Modal states
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);

  // Form states
  const [formData, setFormData] = useState({
    fullName: '',
    contactNo: '',
    email: '',
    dateOfBirth: '',
    gender: 'Female' as Patient['gender'],
    address: '',
    emergencyName: '',
    emergencyPhone: '',
    emergencyRel: 'Spouse',
    medicalNotes: '',
    therapyFocus: '',
  });

  const therapistMap = useMemo(() => new Map(therapists.map((t) => [t.id, t])), [therapists]);

  // Filtered patients
  const filteredPatients = useMemo(() => {
    if (!searchTerm.trim()) return patients;
    const q = searchTerm.toLowerCase();
    return patients.filter(
      (p) =>
        p.fullName.toLowerCase().includes(q) ||
        p.contactNo.toLowerCase().includes(q) ||
        p.email.toLowerCase().includes(q) ||
        p.therapyFocus.toLowerCase().includes(q)
    );
  }, [patients, searchTerm]);

  const selectedPatient = useMemo(
    () => patients.find((p) => p.id === selectedPatientId) || patients[0] || null,
    [patients, selectedPatientId]
  );

  const patientAppointments = useMemo(() => {
    if (!selectedPatient) return [];
    return appointments.filter((apt) => apt.patientId === selectedPatient.id);
  }, [selectedPatient, appointments]);

  const openAddModal = () => {
    setFormData({
      fullName: '',
      contactNo: '',
      email: '',
      dateOfBirth: '',
      gender: 'Female',
      address: '',
      emergencyName: '',
      emergencyPhone: '',
      emergencyRel: 'Spouse',
      medicalNotes: '',
      therapyFocus: '',
    });
    setIsAddModalOpen(true);
  };

  const openEditModal = (p: Patient) => {
    setFormData({
      fullName: p.fullName,
      contactNo: p.contactNo,
      email: p.email,
      dateOfBirth: p.dateOfBirth,
      gender: p.gender,
      address: p.address,
      emergencyName: p.emergencyContact.name,
      emergencyPhone: p.emergencyContact.phone,
      emergencyRel: p.emergencyContact.relationship,
      medicalNotes: p.medicalNotes,
      therapyFocus: p.therapyFocus,
    });
    setIsEditModalOpen(true);
  };

  const handleCreatePatient = (e: React.FormEvent) => {
    e.preventDefault();
    const created = savePatient({
      fullName: formData.fullName,
      contactNo: formData.contactNo,
      email: formData.email,
      dateOfBirth: formData.dateOfBirth,
      gender: formData.gender,
      address: formData.address,
      emergencyContact: {
        name: formData.emergencyName || 'Emergency Contact',
        phone: formData.emergencyPhone || formData.contactNo,
        relationship: formData.emergencyRel || 'Relative',
      },
      medicalNotes: formData.medicalNotes || 'Initial evaluation scheduled.',
      therapyFocus: formData.therapyFocus || 'General Rehabilitation',
      avatarColor: '#0d9488',
    });
    setSelectedPatientId(created.id);
    setIsAddModalOpen(false);
  };

  const handleUpdatePatient = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPatient) return;
    updatePatient({
      ...selectedPatient,
      fullName: formData.fullName,
      contactNo: formData.contactNo,
      email: formData.email,
      dateOfBirth: formData.dateOfBirth,
      gender: formData.gender,
      address: formData.address,
      emergencyContact: {
        name: formData.emergencyName,
        phone: formData.emergencyPhone,
        relationship: formData.emergencyRel,
      },
      medicalNotes: formData.medicalNotes,
      therapyFocus: formData.therapyFocus,
    });
    setIsEditModalOpen(false);
  };

  return (
    <div className="space-y-4">
      {/* Top Header & Search */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-2xs flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-4">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search patient by name, contact phone, or email..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full text-xs pl-9 pr-3 py-2 border border-slate-300 rounded-lg focus:outline-teal-600 bg-white"
          />
        </div>

        <button
          onClick={openAddModal}
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg shadow-2xs transition-colors shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>New Patient Profile</span>
        </button>
      </div>

      {/* Main Split: Left Patient Directory + Right Patient Full Profile */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left: Patient List (4 cols) */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl overflow-hidden shadow-2xs">
          <div className="p-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs text-slate-500 font-semibold uppercase tracking-wider">
            <span>Patients Directory ({filteredPatients.length})</span>
          </div>

          <div className="divide-y divide-slate-100 max-h-[640px] overflow-y-auto">
            {filteredPatients.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400">
                No patients matching search query.
              </div>
            ) : (
              filteredPatients.map((p) => {
                const isSelected = p.id === selectedPatient?.id;
                const aptCount = appointments.filter((a) => a.patientId === p.id).length;

                return (
                  <div
                    key={p.id}
                    onClick={() => setSelectedPatientId(p.id)}
                    className={`p-3.5 cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-teal-50/70 border-l-4 border-l-teal-600'
                        : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-900 truncate">{p.fullName}</p>
                        <p className="text-[11px] text-slate-500 font-mono mt-0.5">{p.contactNo}</p>
                      </div>
                      <span className="text-[10px] font-mono text-teal-800 bg-teal-50 px-2 py-0.5 rounded border border-teal-200 shrink-0">
                        {aptCount} sessions
                      </span>
                    </div>
                    <p className="text-[11px] text-teal-700 font-medium truncate mt-2">
                      Focus: {p.therapyFocus}
                    </p>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Right: Selected Patient Complete Profile & Appointment Records (7 cols) */}
        <div className="lg:col-span-7 space-y-4">
          {selectedPatient ? (
            <>
              {/* Profile Card */}
              <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-2xs space-y-4">
                <div className="flex items-start justify-between">
                  <div className="flex items-center gap-3">
                    <div
                      className="w-12 h-12 rounded-full flex items-center justify-center text-white text-base font-bold shadow-2xs"
                      style={{ backgroundColor: selectedPatient.avatarColor }}
                    >
                      {selectedPatient.fullName
                        .split(' ')
                        .map((n) => n[0])
                        .join('')}
                    </div>
                    <div>
                      <h3 className="text-base font-bold text-slate-900">
                        {selectedPatient.fullName}
                      </h3>
                      <p className="text-xs text-slate-500">
                        Patient ID: <span className="font-mono">{selectedPatient.id}</span> · Registered{' '}
                        {selectedPatient.dateAdded}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => openEditModal(selectedPatient)}
                      className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg border border-slate-200 transition-colors"
                      title="Edit Profile"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => onBookForPatient(selectedPatient.id)}
                      className="px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg shadow-2xs transition-colors flex items-center gap-1"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Book Appointment</span>
                    </button>
                  </div>
                </div>

                {/* Patient Information Grid */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-3 border-t border-slate-100 text-xs">
                  <div className="space-y-1.5">
                    <p className="text-slate-500 flex items-center gap-2">
                      <Phone className="w-3.5 h-3.5 text-slate-400" />
                      <strong className="text-slate-700">Phone:</strong>
                      <span className="font-mono">{selectedPatient.contactNo}</span>
                    </p>
                    <p className="text-slate-500 flex items-center gap-2">
                      <MapPin className="w-3.5 h-3.5 text-slate-400" />
                      <strong className="text-slate-700">Address:</strong>
                      <span>{selectedPatient.address}</span>
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <p className="text-slate-500">
                      <strong className="text-slate-700">DOB & Gender:</strong>{' '}
                      {selectedPatient.dateOfBirth ? `${selectedPatient.dateOfBirth} (${selectedPatient.gender})` : selectedPatient.gender}
                    </p>
                    <p className="text-slate-500">
                      <strong className="text-slate-700">Emergency Contact:</strong>{' '}
                      {selectedPatient.emergencyContact.name} ({selectedPatient.emergencyContact.relationship}) -{' '}
                      <span className="font-mono">{selectedPatient.emergencyContact.phone}</span>
                    </p>
                    <p className="text-teal-800 font-medium">
                      <strong>Therapy Plan:</strong> {selectedPatient.therapyFocus}
                    </p>
                  </div>
                </div>

                {/* Medical & Clinical Notes */}
                <div className="p-3 bg-slate-50 rounded-lg border border-slate-200/80 text-xs">
                  <div className="flex items-center gap-1.5 font-semibold text-slate-700 mb-1">
                    <FileText className="w-3.5 h-3.5 text-teal-700" />
                    <span>Clinical History & Physical Therapy Notes</span>
                  </div>
                  <p className="text-slate-600 leading-relaxed">{selectedPatient.medicalNotes}</p>
                </div>
              </div>

              {/* Patient Appointment Records & Status History */}
              <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-2xs space-y-3">
                <div className="flex items-center justify-between pb-2 border-b border-slate-200">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-700">
                    Appointment History & Status Records ({patientAppointments.length})
                  </h4>
                  <span className="text-[11px] text-slate-400">Click entry to inspect status history</span>
                </div>

                {patientAppointments.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-400 bg-slate-50 rounded-lg">
                    No therapy appointments recorded yet for this patient.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {patientAppointments.map((apt) => {
                      const therapist = therapistMap.get(apt.therapistId);
                      return (
                        <div
                          key={apt.id}
                          onClick={() => onSelectAppointment(apt)}
                          className="p-3 border border-slate-200 rounded-lg hover:border-slate-300 hover:bg-slate-50/80 cursor-pointer transition-colors"
                        >
                          <div className="flex items-center justify-between text-xs">
                            <div className="flex items-center gap-2">
                              <span className="font-semibold text-slate-900">{apt.date}</span>
                              <span className="text-slate-400">·</span>
                              <span className="font-mono text-slate-600">
                                {formatTimeDisplay(apt.startTime)}
                              </span>
                              <span className="text-slate-400">·</span>
                              <span className="text-teal-800 font-medium">
                                with {therapist?.name}
                              </span>
                            </div>
                            <span className="capitalize text-[11px] font-semibold px-2 py-0.5 rounded border border-slate-300 bg-slate-100">
                              {apt.status}
                            </span>
                          </div>
                          <p className="text-xs text-slate-600 mt-1">{apt.sessionType}</p>
                          <div className="mt-1 flex items-center justify-between text-[11px] text-slate-400">
                            <span>{apt.statusHistory.length} status events recorded</span>
                            {apt.reminderSent && (
                              <span className="text-emerald-700 font-medium">
                                ✓ Reminder sent ({apt.reminderSentAt?.substring(5, 10)})
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="p-12 text-center text-slate-400 bg-white border border-slate-200 rounded-xl">
              Select a patient from the directory to view profile and session history.
            </div>
          )}
        </div>
      </div>

      {/* Add / Edit Patient Modal */}
      {(isAddModalOpen || isEditModalOpen) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-hidden">
          <div className="relative w-full max-w-lg bg-white rounded-xl shadow-xl border border-slate-200 flex flex-col max-h-[90vh] overflow-hidden">
            <div className="shrink-0 flex items-center justify-between px-5 sm:px-6 py-4 border-b border-slate-200 bg-slate-50">
              <h3 className="text-base font-semibold text-slate-900">
                {isAddModalOpen ? 'Register New Patient Profile' : 'Edit Patient Profile'}
              </h3>
              <button
                onClick={() => {
                  setIsAddModalOpen(false);
                  setIsEditModalOpen(false);
                }}
                className="p-1 text-slate-400 hover:text-slate-600 rounded"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form
              onSubmit={isAddModalOpen ? handleCreatePatient : handleUpdatePatient}
              className="flex flex-col flex-1 min-h-0 overflow-hidden text-xs"
            >
              <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-4">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Full Patient Name *</label>
                <input
                  type="text"
                  value={formData.fullName}
                  onChange={(e) => setFormData({ ...formData, fullName: e.target.value })}
                  placeholder="e.g. Clara Vance"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Contact Phone Number *</label>
                  <input
                    type="tel"
                    value={formData.contactNo}
                    onChange={(e) => setFormData({ ...formData, contactNo: e.target.value })}
                    placeholder="+60 12-345 6789"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                    required
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Email Address *</label>
                  <input
                    type="email"
                    value={formData.email}
                    onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                    placeholder="patient@example.com"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                    required
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Date of Birth</label>
                  <input
                    type="date"
                    value={formData.dateOfBirth}
                    onChange={(e) => setFormData({ ...formData, dateOfBirth: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Gender</label>
                  <select
                    value={formData.gender}
                    onChange={(e) => setFormData({ ...formData, gender: e.target.value as Patient['gender'] })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="Female">Female</option>
                    <option value="Male">Male</option>
                    <option value="Non-binary">Non-binary</option>
                    <option value="Other">Other</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Residential Address</label>
                <input
                  type="text"
                  value={formData.address}
                  onChange={(e) => setFormData({ ...formData, address: e.target.value })}
                  placeholder="Street, City, State"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                />
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Emergency Name</label>
                  <input
                    type="text"
                    value={formData.emergencyName}
                    onChange={(e) => setFormData({ ...formData, emergencyName: e.target.value })}
                    placeholder="Contact Name"
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Emergency Phone</label>
                  <input
                    type="tel"
                    value={formData.emergencyPhone}
                    onChange={(e) => setFormData({ ...formData, emergencyPhone: e.target.value })}
                    placeholder="Phone"
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Relationship</label>
                  <input
                    type="text"
                    value={formData.emergencyRel}
                    onChange={(e) => setFormData({ ...formData, emergencyRel: e.target.value })}
                    placeholder="Spouse / Parent"
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Therapy Focus / Primary Need</label>
                <input
                  type="text"
                  value={formData.therapyFocus}
                  onChange={(e) => setFormData({ ...formData, therapyFocus: e.target.value })}
                  placeholder="e.g. Post-op rotator cuff repair, stroke rehabilitation"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Medical & Clinical Notes</label>
                <textarea
                  rows={3}
                  value={formData.medicalNotes}
                  onChange={(e) => setFormData({ ...formData, medicalNotes: e.target.value })}
                  placeholder="Past surgeries, precautions, range of motion limitations, allergies..."
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                />
              </div>

              </div>

              <div className="shrink-0 flex justify-end gap-2 px-5 sm:px-6 py-3 border-t border-slate-200 bg-slate-50">
                <button
                  type="button"
                  onClick={() => {
                    setIsAddModalOpen(false);
                    setIsEditModalOpen(false);
                  }}
                  className="px-3 py-1.5 text-slate-600 hover:bg-slate-100 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg shadow-sm"
                >
                  {isAddModalOpen ? 'Save Patient Profile' : 'Update Profile'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
