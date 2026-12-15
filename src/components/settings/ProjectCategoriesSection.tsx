"use client";

import React, { useState } from "react";
import { Plus, Edit2, Trash2, Check, X, AlertTriangle, Layers, Power } from "lucide-react";
import { useAuthStore } from "@/lib/store/auth.store";
import { toast } from "@/lib/store/toast.store";
import {
  useCategories,
  useCreateCategory,
  useUpdateCategory,
  useDeleteCategory,
} from "@/hooks/useCategories";
import type { ProjectCategory } from "@/lib/store/types";

export function ProjectCategoriesSection() {
  const firm = useAuthStore((s) => s.firm);
  const firmId = firm?.id || "";

  const { data: categories = [], isLoading, isError } = useCategories(firmId, {
    includeInactive: true,
  });

  const createCategoryMut = useCreateCategory(firmId);
  const updateCategoryMut = useUpdateCategory(firmId);
  const deleteCategoryMut = useDeleteCategory(firmId);

  // Modal States
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [editingCategory, setEditingCategory] = useState<ProjectCategory | null>(null);
  const [deletingCategory, setDeletingCategory] = useState<ProjectCategory | null>(null);

  // Add Form State
  const [addName, setAddName] = useState("");
  const [addDescription, setAddDescription] = useState("");
  const [addIsActive, setAddIsActive] = useState(true);
  const [addError, setAddError] = useState("");

  // Edit Form State
  const [editName, setEditName] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editIsActive, setEditIsActive] = useState(true);
  const [editError, setEditError] = useState("");

  // Delete / Reassignment State
  const [replacementCategoryId, setReplacementCategoryId] = useState("");
  const [deleteError, setDeleteError] = useState("");

  // Handlers
  const handleOpenAdd = () => {
    setAddName("");
    setAddDescription("");
    setAddIsActive(true);
    setAddError("");
    setIsAddOpen(true);
  };

  const handleSaveAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = addName.trim();
    if (!trimmed) {
      return setAddError("Category name is required.");
    }
    if (trimmed.length > 80) {
      return setAddError("Category name cannot exceed 80 characters.");
    }
    const exists = categories.some(
      (c) => c.name.toLowerCase() === trimmed.toLowerCase()
    );
    if (exists) {
      return setAddError(`A category named "${trimmed}" already exists.`);
    }

    try {
      await createCategoryMut.mutateAsync({
        name: trimmed,
        description: addDescription.trim() || undefined,
        isActive: addIsActive,
      });
      toast(`Category "${trimmed}" created successfully`, "success");
      setIsAddOpen(false);
    } catch (err: any) {
      setAddError(err.message || "Failed to create category");
    }
  };

  const handleOpenEdit = (cat: ProjectCategory) => {
    setEditingCategory(cat);
    setEditName(cat.name);
    setEditDescription(cat.description || "");
    setEditIsActive(cat.isActive);
    setEditError("");
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCategory) return;
    const trimmed = editName.trim();
    if (!trimmed) {
      return setEditError("Category name cannot be empty.");
    }
    if (trimmed.length > 80) {
      return setEditError("Category name cannot exceed 80 characters.");
    }
    const exists = categories.some(
      (c) =>
        c.id !== editingCategory.id &&
        c.name.toLowerCase() === trimmed.toLowerCase()
    );
    if (exists) {
      return setEditError(`A category named "${trimmed}" already exists.`);
    }

    try {
      await updateCategoryMut.mutateAsync({
        categoryId: editingCategory.id,
        data: {
          name: trimmed,
          description: editDescription.trim() || null,
          isActive: editIsActive,
        },
      });
      toast(`Category "${trimmed}" updated`, "success");
      setEditingCategory(null);
    } catch (err: any) {
      setEditError(err.message || "Failed to update category");
    }
  };

  const handleToggleActive = async (cat: ProjectCategory) => {
    try {
      await updateCategoryMut.mutateAsync({
        categoryId: cat.id,
        data: {
          isActive: !cat.isActive,
        },
      });
      toast(
        `Category "${cat.name}" is now ${!cat.isActive ? "Active" : "Inactive"}`,
        "success"
      );
    } catch (err: any) {
      toast(err.message || "Failed to update category status", "error");
    }
  };

  const handleOpenDelete = (cat: ProjectCategory) => {
    setDeletingCategory(cat);
    setDeleteError("");
    const activeOthers = categories.filter((c) => c.id !== cat.id && c.isActive);
    setReplacementCategoryId(activeOthers[0]?.id || "");
  };

  const handleConfirmDelete = async () => {
    if (!deletingCategory) return;
    const projectCount = deletingCategory._count?.projects ?? 0;

    if (projectCount > 0 && !replacementCategoryId) {
      return setDeleteError("Please select a replacement category.");
    }

    try {
      await deleteCategoryMut.mutateAsync({
        categoryId: deletingCategory.id,
        replacementCategoryId: projectCount > 0 ? replacementCategoryId : undefined,
      });
      toast(`Category "${deletingCategory.name}" removed`, "success");
      setDeletingCategory(null);
    } catch (err: any) {
      setDeleteError(err.message || "Failed to remove category");
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 24, maxWidth: 1000 }}>
      {/* Header card */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 16,
          padding: "24px 28px",
          background: "linear-gradient(160deg, #1C1C1C 0%, #121212 100%)",
          borderRadius: 14,
          border: "1px solid #2B2B2B",
        }}
      >
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <div
              style={{
                width: 32,
                height: 32,
                borderRadius: 8,
                background: "rgba(47, 117, 86, 0.2)",
                border: "1px solid rgba(47, 117, 86, 0.4)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                color: "#6FDC95",
              }}
            >
              <Layers size={18} strokeWidth={1.5} />
            </div>
            <h2
              style={{
                fontSize: 18,
                fontFamily: "var(--font-display), 'Poppins', sans-serif",
                fontWeight: 700,
                color: "#FFFFFF",
                margin: 0,
                letterSpacing: "-0.01em",
              }}
            >
              Project Categories
            </h2>
          </div>
          <p style={{ fontSize: 13, color: "#8A8580", margin: "6px 0 0" }}>
            Classify architectural projects by building typology. Categories are enforced across creation, editing, and reporting.
          </p>
        </div>

        <button
          type="button"
          onClick={handleOpenAdd}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 8,
            padding: "9px 18px",
            background: "#2F7556",
            border: "1px solid rgba(111, 220, 149, 0.3)",
            borderRadius: 8,
            color: "#FFFFFF",
            fontSize: 13,
            fontWeight: 600,
            cursor: "pointer",
            transition: "all 150ms ease",
          }}
          onMouseEnter={(e) => (e.currentTarget.style.background = "#286349")}
          onMouseLeave={(e) => (e.currentTarget.style.background = "#2F7556")}
        >
          <Plus size={15} strokeWidth={2} />
          Add Category
        </button>
      </div>

      {/* Categories table container */}
      <div
        style={{
          background: "#141414",
          borderRadius: 12,
          border: "1px solid #2B2B2B",
          overflow: "hidden",
        }}
      >
        {isLoading ? (
          <div style={{ padding: 48, textAlign: "center", color: "#8A8580", fontSize: 14 }}>
            Loading project categories…
          </div>
        ) : isError ? (
          <div style={{ padding: 48, textAlign: "center", color: "#FF9A8F", fontSize: 14 }}>
            Failed to load categories. Please try refreshing.
          </div>
        ) : categories.length === 0 ? (
          <div style={{ padding: 48, textAlign: "center", color: "#8A8580", fontSize: 14 }}>
            No project categories found. Click "Add Category" to create one.
          </div>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table className="m-cards" style={{ width: "100%", borderCollapse: "collapse", textAlign: "left" }}>
              <thead>
                <tr
                  style={{
                    borderBottom: "1px solid #2B2B2B",
                    background: "rgba(0, 0, 0, 0.3)",
                  }}
                >
                  <th style={{ padding: "14px 20px", fontSize: 12, fontWeight: 600, color: "#8A8580", letterSpacing: "0.05em", textTransform: "uppercase" }}>
                    Category Name
                  </th>
                  <th style={{ padding: "14px 20px", fontSize: 12, fontWeight: 600, color: "#8A8580", letterSpacing: "0.05em", textTransform: "uppercase" }}>
                    Status
                  </th>
                  <th style={{ padding: "14px 20px", fontSize: 12, fontWeight: 600, color: "#8A8580", letterSpacing: "0.05em", textTransform: "uppercase" }}>
                    In-Use Projects
                  </th>
                  <th style={{ padding: "14px 20px", fontSize: 12, fontWeight: 600, color: "#8A8580", letterSpacing: "0.05em", textTransform: "uppercase", textAlign: "right" }}>
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody>
                {categories.map((cat, idx) => {
                  const projectCount = cat._count?.projects ?? 0;
                  return (
                    <tr
                      key={cat.id}
                      style={{
                        borderBottom: idx < categories.length - 1 ? "1px solid rgba(255, 255, 255, 0.05)" : "none",
                        transition: "background 150ms ease",
                      }}
                      className="hover:bg-white/[0.02]"
                    >
                      <td style={{ padding: "14px 20px" }}>
                        <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                          <span style={{ fontSize: 14, fontWeight: 600, color: cat.isActive ? "#FFFFFF" : "#8A8580" }}>
                            {cat.name}
                          </span>
                          {cat.description && (
                            <span style={{ fontSize: 12, color: "#8A8580" }}>
                              {cat.description}
                            </span>
                          )}
                        </div>
                      </td>

                      <td data-label="Status" style={{ padding: "14px 20px" }}>
                        {cat.isActive ? (
                          <span
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              gap: 5,
                              padding: "3px 10px",
                              borderRadius: 99,
                              fontSize: 11,
                              fontWeight: 600,
                              background: "rgba(111, 220, 149, 0.12)",
                              border: "1px solid rgba(111, 220, 149, 0.25)",
                              color: "#6FDC95",
                            }}
                          >
                            <span style={{ width: 6, height: 6, borderRadius: "50%", background: "#6FDC95" }} />
                            Active
                          </span>
                        ) : (
                          <span
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              gap: 5,
                              padding: "3px 10px",
                              borderRadius: 99,
                              fontSize: 11,
                              fontWeight: 600,
                              background: "rgba(255, 255, 255, 0.04)",
                              border: "1px solid rgba(255, 255, 255, 0.1)",
                              color: "#8A8580",
                            }}
                          >
                            <span style={{ width: 6, height: 6, borderRadius: "50%", background: "#8A8580" }} />
                            Inactive
                          </span>
                        )}
                      </td>

                      <td data-label="In-Use Projects" style={{ padding: "14px 20px" }}>
                        <span
                          style={{
                            fontSize: 12,
                            fontFamily: "var(--font-mono), monospace",
                            color: projectCount > 0 ? "#6FDC95" : "#8A8580",
                            background: projectCount > 0 ? "rgba(47, 117, 86, 0.12)" : "rgba(255, 255, 255, 0.03)",
                            border: `1px solid ${projectCount > 0 ? "rgba(47, 117, 86, 0.25)" : "rgba(255, 255, 255, 0.06)"}`,
                            padding: "3px 10px",
                            borderRadius: 6,
                          }}
                        >
                          {projectCount} {projectCount === 1 ? "project" : "projects"}
                        </span>
                      </td>

                      <td data-label="Actions" style={{ padding: "14px 20px", textAlign: "right" }}>
                        <div style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                          {/* Toggle Active Button */}
                          <button
                            type="button"
                            onClick={() => handleToggleActive(cat)}
                            title={cat.isActive ? "Deactivate category" : "Activate category"}
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              gap: 4,
                              padding: "5px 10px",
                              borderRadius: 6,
                              fontSize: 11,
                              fontWeight: 500,
                              border: "1px solid #2B2B2B",
                              background: cat.isActive ? "#1A1A1A" : "rgba(47, 117, 86, 0.2)",
                              color: cat.isActive ? "#CFCAC4" : "#6FDC95",
                              cursor: "pointer",
                              transition: "all 150ms ease",
                            }}
                          >
                            <Power size={11} />
                            {cat.isActive ? "Deactivate" : "Activate"}
                          </button>

                          {/* Edit Button */}
                          <button
                            type="button"
                            onClick={() => handleOpenEdit(cat)}
                            title="Edit / Rename"
                            style={{
                              padding: "6px 10px",
                              borderRadius: 6,
                              border: "1px solid #2B2B2B",
                              background: "#1A1A1A",
                              color: "#CFCAC4",
                              cursor: "pointer",
                              display: "inline-flex",
                              alignItems: "center",
                              justifyContent: "center",
                            }}
                            onMouseEnter={(e) => (e.currentTarget.style.background = "#262626")}
                            onMouseLeave={(e) => (e.currentTarget.style.background = "#1A1A1A")}
                          >
                            <Edit2 size={13} />
                          </button>

                          {/* Remove Button */}
                          <button
                            type="button"
                            onClick={() => handleOpenDelete(cat)}
                            title="Remove category"
                            style={{
                              padding: "6px 10px",
                              borderRadius: 6,
                              border: "1px solid rgba(239, 68, 68, 0.25)",
                              background: "rgba(239, 68, 68, 0.08)",
                              color: "#FF9A8F",
                              cursor: "pointer",
                              display: "inline-flex",
                              alignItems: "center",
                              justifyContent: "center",
                            }}
                            onMouseEnter={(e) => (e.currentTarget.style.background = "rgba(239, 68, 68, 0.18)")}
                            onMouseLeave={(e) => (e.currentTarget.style.background = "rgba(239, 68, 68, 0.08)")}
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* ─── ADD CATEGORY MODAL ─── */}
      {isAddOpen && (
        <div className="m-dialog"
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0, 0, 0, 0.75)",
            backdropFilter: "blur(4px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 1000,
            padding: 20,
          }}
        >
          <div
            style={{
              width: "100%",
              maxWidth: 480,
              background: "#141414",
              border: "1px solid #2B2B2B",
              borderRadius: 14,
              padding: 24,
              boxShadow: "0 20px 40px rgba(0, 0, 0, 0.6)",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 18 }}>
              <h3 style={{ margin: 0, fontSize: 16, fontWeight: 600, color: "#FFFFFF" }}>
                Add Project Category
              </h3>
              <button
                type="button"
                onClick={() => setIsAddOpen(false)}
                style={{ background: "none", border: "none", color: "#8A8580", cursor: "pointer" }}
              >
                <X size={16} />
              </button>
            </div>

            {addError && (
              <div
                style={{
                  padding: "10px 14px",
                  borderRadius: 8,
                  background: "rgba(239, 68, 68, 0.1)",
                  border: "1px solid rgba(239, 68, 68, 0.3)",
                  color: "#FF9A8F",
                  fontSize: 12,
                  marginBottom: 16,
                }}
              >
                {addError}
              </div>
            )}

            <form onSubmit={handleSaveAdd} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <div>
                <label style={{ display: "block", fontSize: 12, fontWeight: 500, color: "#CFCAC4", marginBottom: 6 }}>
                  Category Name <span style={{ color: "#EF4444" }}>*</span>
                </label>
                <input
                  type="text"
                  autoFocus
                  required
                  maxLength={80}
                  value={addName}
                  onChange={(e) => setAddName(e.target.value)}
                  placeholder="e.g., Commercial Office"
                  style={{
                    width: "100%",
                    padding: "9px 12px",
                    background: "#0D0D0D",
                    border: "1px solid #2B2B2B",
                    borderRadius: 8,
                    color: "#FFFFFF",
                    fontSize: 13,
                    outline: "none",
                    boxSizing: "border-box",
                  }}
                />
              </div>

              <div>
                <label style={{ display: "block", fontSize: 12, fontWeight: 500, color: "#CFCAC4", marginBottom: 6 }}>
                  Description (optional)
                </label>
                <textarea
                  rows={2}
                  maxLength={255}
                  value={addDescription}
                  onChange={(e) => setAddDescription(e.target.value)}
                  placeholder="Brief note on when this category applies…"
                  style={{
                    width: "100%",
                    padding: "9px 12px",
                    background: "#0D0D0D",
                    border: "1px solid #2B2B2B",
                    borderRadius: 8,
                    color: "#FFFFFF",
                    fontSize: 13,
                    outline: "none",
                    boxSizing: "border-box",
                    resize: "none",
                  }}
                />
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 4 }}>
                <input
                  type="checkbox"
                  id="add-category-active"
                  checked={addIsActive}
                  onChange={(e) => setAddIsActive(e.target.checked)}
                  style={{ width: 16, height: 16, accentColor: "#2F7556", cursor: "pointer" }}
                />
                <label htmlFor="add-category-active" style={{ fontSize: 13, color: "#FFFFFF", cursor: "pointer" }}>
                  Active immediately (selectable for new projects)
                </label>
              </div>

              <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, marginTop: 12 }}>
                <button
                  type="button"
                  onClick={() => setIsAddOpen(false)}
                  style={{
                    padding: "8px 16px",
                    background: "transparent",
                    border: "1px solid #2B2B2B",
                    borderRadius: 8,
                    color: "#CFCAC4",
                    fontSize: 13,
                    cursor: "pointer",
                  }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={createCategoryMut.isPending}
                  style={{
                    padding: "8px 18px",
                    background: "#2F7556",
                    border: "none",
                    borderRadius: 8,
                    color: "#FFFFFF",
                    fontSize: 13,
                    fontWeight: 600,
                    cursor: createCategoryMut.isPending ? "not-allowed" : "pointer",
                    opacity: createCategoryMut.isPending ? 0.6 : 1,
                  }}
                >
                  {createCategoryMut.isPending ? "Saving…" : "Save Category"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ─── EDIT / RENAME CATEGORY MODAL ─── */}
      {editingCategory && (
        <div className="m-dialog"
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0, 0, 0, 0.75)",
            backdropFilter: "blur(4px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 1000,
            padding: 20,
          }}
        >
          <div
            style={{
              width: "100%",
              maxWidth: 480,
              background: "#141414",
              border: "1px solid #2B2B2B",
              borderRadius: 14,
              padding: 24,
              boxShadow: "0 20px 40px rgba(0, 0, 0, 0.6)",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 18 }}>
              <h3 style={{ margin: 0, fontSize: 16, fontWeight: 600, color: "#FFFFFF" }}>
                Edit Category
              </h3>
              <button
                type="button"
                onClick={() => setEditingCategory(null)}
                style={{ background: "none", border: "none", color: "#8A8580", cursor: "pointer" }}
              >
                <X size={16} />
              </button>
            </div>

            {editError && (
              <div
                style={{
                  padding: "10px 14px",
                  borderRadius: 8,
                  background: "rgba(239, 68, 68, 0.1)",
                  border: "1px solid rgba(239, 68, 68, 0.3)",
                  color: "#FF9A8F",
                  fontSize: 12,
                  marginBottom: 16,
                }}
              >
                {editError}
              </div>
            )}

            <form onSubmit={handleSaveEdit} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <div>
                <label style={{ display: "block", fontSize: 12, fontWeight: 500, color: "#CFCAC4", marginBottom: 6 }}>
                  Category Name <span style={{ color: "#EF4444" }}>*</span>
                </label>
                <input
                  type="text"
                  autoFocus
                  required
                  maxLength={80}
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  style={{
                    width: "100%",
                    padding: "9px 12px",
                    background: "#0D0D0D",
                    border: "1px solid #2B2B2B",
                    borderRadius: 8,
                    color: "#FFFFFF",
                    fontSize: 13,
                    outline: "none",
                    boxSizing: "border-box",
                  }}
                />
              </div>

              <div>
                <label style={{ display: "block", fontSize: 12, fontWeight: 500, color: "#CFCAC4", marginBottom: 6 }}>
                  Description (optional)
                </label>
                <textarea
                  rows={2}
                  maxLength={255}
                  value={editDescription}
                  onChange={(e) => setEditDescription(e.target.value)}
                  style={{
                    width: "100%",
                    padding: "9px 12px",
                    background: "#0D0D0D",
                    border: "1px solid #2B2B2B",
                    borderRadius: 8,
                    color: "#FFFFFF",
                    fontSize: 13,
                    outline: "none",
                    boxSizing: "border-box",
                    resize: "none",
                  }}
                />
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 4 }}>
                <input
                  type="checkbox"
                  id="edit-category-active"
                  checked={editIsActive}
                  onChange={(e) => setEditIsActive(e.target.checked)}
                  style={{ width: 16, height: 16, accentColor: "#2F7556", cursor: "pointer" }}
                />
                <label htmlFor="edit-category-active" style={{ fontSize: 13, color: "#FFFFFF", cursor: "pointer" }}>
                  Active (available for new projects)
                </label>
              </div>

              <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, marginTop: 12 }}>
                <button
                  type="button"
                  onClick={() => setEditingCategory(null)}
                  style={{
                    padding: "8px 16px",
                    background: "transparent",
                    border: "1px solid #2B2B2B",
                    borderRadius: 8,
                    color: "#CFCAC4",
                    fontSize: 13,
                    cursor: "pointer",
                  }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={updateCategoryMut.isPending}
                  style={{
                    padding: "8px 18px",
                    background: "#2F7556",
                    border: "none",
                    borderRadius: 8,
                    color: "#FFFFFF",
                    fontSize: 13,
                    fontWeight: 600,
                    cursor: updateCategoryMut.isPending ? "not-allowed" : "pointer",
                    opacity: updateCategoryMut.isPending ? 0.6 : 1,
                  }}
                >
                  {updateCategoryMut.isPending ? "Saving…" : "Save Changes"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ─── DELETE / REASSIGNMENT MODAL ─── */}
      {deletingCategory && (
        <div className="m-dialog"
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0, 0, 0, 0.75)",
            backdropFilter: "blur(4px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 1000,
            padding: 20,
          }}
        >
          <div
            style={{
              width: "100%",
              maxWidth: 480,
              background: "#141414",
              border: "1px solid #2B2B2B",
              borderRadius: 14,
              padding: 24,
              boxShadow: "0 20px 40px rgba(0, 0, 0, 0.6)",
            }}
          >
            <div style={{ display: "flex", alignItems: "flex-start", gap: 12, marginBottom: 16 }}>
              <div
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: "50%",
                  background: "rgba(239, 68, 68, 0.15)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  color: "#FF9A8F",
                  flexShrink: 0,
                }}
              >
                <AlertTriangle size={18} />
              </div>
              <div>
                <h3 style={{ margin: 0, fontSize: 16, fontWeight: 600, color: "#FFFFFF" }}>
                  Remove Category
                </h3>
                <p style={{ margin: "4px 0 0", fontSize: 13, color: "#8A8580" }}>
                  {(deletingCategory._count?.projects ?? 0) > 0
                    ? `This category is currently referenced by ${deletingCategory._count?.projects} project(s).`
                    : `Are you sure you want to remove "${deletingCategory.name}"?`}
                </p>
              </div>
            </div>

            {deleteError && (
              <div
                style={{
                  padding: "10px 14px",
                  borderRadius: 8,
                  background: "rgba(239, 68, 68, 0.1)",
                  border: "1px solid rgba(239, 68, 68, 0.3)",
                  color: "#FF9A8F",
                  fontSize: 12,
                  marginBottom: 16,
                }}
              >
                {deleteError}
              </div>
            )}

            {(deletingCategory._count?.projects ?? 0) > 0 ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                <p style={{ margin: 0, fontSize: 13, color: "#CFCAC4", lineHeight: 1.5 }}>
                  To maintain database integrity, select a replacement category. All affected projects will be atomically reassigned to the selected active category before removal.
                </p>

                <div>
                  <label style={{ display: "block", fontSize: 12, fontWeight: 500, color: "#CFCAC4", marginBottom: 6 }}>
                    Select Replacement Category <span style={{ color: "#EF4444" }}>*</span>
                  </label>
                  <select
                    value={replacementCategoryId}
                    onChange={(e) => setReplacementCategoryId(e.target.value)}
                    style={{
                      width: "100%",
                      padding: "9px 12px",
                      background: "#0D0D0D",
                      border: "1px solid #2B2B2B",
                      borderRadius: 8,
                      color: "#FFFFFF",
                      fontSize: 13,
                      outline: "none",
                      boxSizing: "border-box",
                    }}
                  >
                    <option value="">— Select active replacement —</option>
                    {categories
                      .filter((c) => c.id !== deletingCategory.id && c.isActive)
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                  </select>
                </div>

                <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, marginTop: 12 }}>
                  <button
                    type="button"
                    onClick={() => setDeletingCategory(null)}
                    style={{
                      padding: "8px 16px",
                      background: "transparent",
                      border: "1px solid #2B2B2B",
                      borderRadius: 8,
                      color: "#CFCAC4",
                      fontSize: 13,
                      cursor: "pointer",
                    }}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={deleteCategoryMut.isPending || !replacementCategoryId}
                    onClick={handleConfirmDelete}
                    style={{
                      padding: "8px 18px",
                      background: "#EF4444",
                      border: "none",
                      borderRadius: 8,
                      color: "#FFFFFF",
                      fontSize: 13,
                      fontWeight: 600,
                      cursor:
                        deleteCategoryMut.isPending || !replacementCategoryId ? "not-allowed" : "pointer",
                      opacity: deleteCategoryMut.isPending || !replacementCategoryId ? 0.6 : 1,
                    }}
                  >
                    {deleteCategoryMut.isPending ? "Reassigning…" : "Reassign & Remove"}
                  </button>
                </div>
              </div>
            ) : (
              <div>
                <p style={{ margin: "0 0 18px", fontSize: 13, color: "#CFCAC4" }}>
                  This category is not currently used by any projects. It can be safely removed.
                </p>
                <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
                  <button
                    type="button"
                    onClick={() => setDeletingCategory(null)}
                    style={{
                      padding: "8px 16px",
                      background: "transparent",
                      border: "1px solid #2B2B2B",
                      borderRadius: 8,
                      color: "#CFCAC4",
                      fontSize: 13,
                      cursor: "pointer",
                    }}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={deleteCategoryMut.isPending}
                    onClick={handleConfirmDelete}
                    style={{
                      padding: "8px 18px",
                      background: "#EF4444",
                      border: "none",
                      borderRadius: 8,
                      color: "#FFFFFF",
                      fontSize: 13,
                      fontWeight: 600,
                      cursor: deleteCategoryMut.isPending ? "not-allowed" : "pointer",
                      opacity: deleteCategoryMut.isPending ? 0.6 : 1,
                    }}
                  >
                    {deleteCategoryMut.isPending ? "Removing…" : "Remove"}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
