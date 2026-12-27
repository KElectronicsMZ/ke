let activeInputTarget = null; // Tracks the currently selected table cell input
let sortDirection = {}; // Tracks if column is sorting 'asc' or 'desc'
let SYSTEM_PAGE_SIZE = 50;
let systemCurrentPage = 0;
let lastSystemDisplayData = [];

function parseSystemOrderDateMs(val) {
    const s = String(val || '').trim();
    if (!s) return 0;
    let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
    if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime() || 0;
    m = s.match(/^(\d{1,2})([-/.])(\d{1,2})\2(\d{4})/);
    if (m) {
        const a = Number(m[1]);
        const b = Number(m[3]);
        const y = Number(m[4]);
        const isMonthFirst = (m[2] === '.' || m[2] === '/') && a <= 12 && b > 12;
        const day = isMonthFirst ? b : a;
        const month = isMonthFirst ? a : b;
        return new Date(y, month - 1, day).getTime() || 0;
    }
    const fallback = Date.parse(s);
    return Number.isNaN(fallback) ? 0 : fallback;
}

function sortSystemOrdersNewestFirst(list) {
    if (!Array.isArray(list)) return [];
    return list.sort((a, b) => parseSystemOrderDateMs(b?.date) - parseSystemOrderDateMs(a?.date));
}

// --- 1. SYSTEM MENU ENTRY ---
document.getElementById('btnSystem').addEventListener('click', () => {
    menuPage.classList.remove('active');
    systemPage.classList.add('active');
    
    const now = new Date();
    const past30 = new Date();
    past30.setDate(now.getDate() - 30);
    
    const formatInputDate = (dateObj) => {
        const y = dateObj.getFullYear();
        const m = String(dateObj.getMonth() + 1).padStart(2, '0');
        const d = String(dateObj.getDate()).padStart(2, '0');
        return `${y}-${m}-${d}`;
    };

    const startDateInput = document.getElementById('systemStartDate');
    const endDateInput = document.getElementById('systemEndDate');
    
    if (startDateInput && !startDateInput.value) startDateInput.value = formatInputDate(past30);
    if (endDateInput && !endDateInput.value) endDateInput.value = formatInputDate(now);
});

// --- 2. SYSTEM MENU EXIT (CANCEL) ---
document.getElementById('systemCancelBtn').addEventListener('click', () => {
    if (Object.keys(window.editedOrders).length > 0) {
        if (!confirm("You have unsaved inline changes. Are you sure you want to discard them?")) {
            return;
        }
    }
    window.editedOrders = {};
    systemPage.classList.remove('active');
    menuPage.classList.add('active');
});

// --- 3. SYSTEM MENU EXIT (HUB) ---
document.getElementById('systemHubBtn').addEventListener('click', () => {
    if (Object.keys(window.editedOrders).length > 0) {
        if (!confirm("You have unsaved inline changes. Are you sure you want to leave for the HUB?")) {
            return;
        }
    }
    
    window.editedOrders = {};
    window.databaseOrders = [];
    
    const tableBody = document.getElementById('tableBody');
    if (tableBody) tableBody.innerHTML = '';
    
    systemPage.classList.remove('active');
    menuPage.classList.add('active');
});

// --- 6. DATA VISUALIZATION ENGINE (DYNAMIC TABLE) ---
async function loadDatabaseData() {
    showGlobalLoader("Fetching System Records..."); 
    
    const startInput = document.getElementById('systemStartDate').value;
    const endInput = document.getElementById('systemEndDate').value;
    
    let data = [];
    
    if (startInput && endInput) {
        const start = new Date(`${startInput}T00:00:00`);
        const end = new Date(`${endInput}T00:00:00`);
        
        let dateStringsToFetch = [];
        let currentDay = new Date(start);
        
        // Loop through every day in the selected range
        while (currentDay <= end) {
            const dd = String(currentDay.getDate()).padStart(2, '0');
            const mm = String(currentDay.getMonth() + 1).padStart(2, '0');
            const yyyy = currentDay.getFullYear();
            
            // Primary KE standard DD-MM-YYYY + fallbacks for legacy formats
            dateStringsToFetch.push(`${dd}-${mm}-${yyyy}`); // Example: 28-07-2026
            dateStringsToFetch.push(`${mm}.${dd}.${yyyy}`); // Legacy: 07.28.2026
            dateStringsToFetch.push(`${mm}/${dd}/${yyyy}`); // Legacy: 07/28/2026
            dateStringsToFetch.push(`${dd}.${mm}.${yyyy}`); // Fallback
            dateStringsToFetch.push(`${dd}/${mm}/${yyyy}`); // Fallback
            
            // Move to the next day in the loop
            currentDay.setDate(currentDay.getDate() + 1);
        }
        
        // Use the pagination engine to ask Supabase ONLY for these specific text dates
        data = await fetchAllRecords('orders', 'date', dateStringsToFetch);
    } else {
        // Fallback: If the dates are empty, fetch everything
        data = await fetchAllRecords('orders');
    }
    
    if (!data) {
        hideGlobalLoader(); 
        alert("Error loading data from database. Please check your connection.");
        return;
    }
    
    window.databaseOrders = sortSystemOrdersNewestFirst(data || []);
    systemCurrentPage = 0;
    window.editedOrders = {};
    renderTableStructure();
    
    hideGlobalLoader(); 
}

// Hook up the Apply Range button
const applySystemDateBtn = document.getElementById('btnApplySystemDate');
if (applySystemDateBtn) {
    applySystemDateBtn.addEventListener('click', () => {
        loadDatabaseData(); 
    });
}

// --- GET A LIST (BATCH FETCH) LOGIC FOR SYSTEM PAGE ---

// 1. Toggle the hidden text area
const btnToggleGetList = document.getElementById('btnToggleGetList');
const systemGetListContainer = document.getElementById('systemGetListContainer');

if (btnToggleGetList && systemGetListContainer) {
    btnToggleGetList.addEventListener('click', () => {
        if (systemGetListContainer.style.display === 'none') {
            systemGetListContainer.style.display = 'flex';
        } else {
            systemGetListContainer.style.display = 'none';
        }
    });
}

// 2. Fetch the specific orders and draw the table
const btnFetchSystemList = document.getElementById('btnFetchSystemList');
const systemBatchSoInput = document.getElementById('systemBatchSoInput');

if (btnFetchSystemList && systemBatchSoInput) {
    btnFetchSystemList.addEventListener('click', async () => {
        const rawText = systemBatchSoInput.value;
        // Split by comma or newline and clean up spaces
        const soList = rawText.split(/[\n,]+/).map(s => s.trim()).filter(s => s);

        if (soList.length === 0) {
            alert("Please paste at least one SO number.");
            return;
        }

        showGlobalLoader("Fetching specific orders...");

        // Use the pagination engine to ask Supabase ONLY for these specific SOs
        const data = await fetchAllRecords('orders', 'so', soList);

        hideGlobalLoader();

        if (!data) {
            alert("Error loading data from database. Please check your connection.");
            return;
        }

        // Check for missing orders
        const foundSOs = data.map(d => String(d.so));
        const missingSOs = soList.filter(so => !foundSOs.includes(String(so)));

        if (missingSOs.length > 0) {
            alert(`Fetched ${data.length} orders.\n\n⚠️ Could not find ${missingSOs.length} order(s) in the system: \n${missingSOs.join(', ')}`);
        } else {
            alert(`Success! Fetched all ${data.length} orders.`);
        }

        // Wipe the existing table memory and replace it with ONLY the new data
        window.databaseOrders = sortSystemOrdersNewestFirst(data || []);
    systemCurrentPage = 0;
        window.editedOrders = {}; // Wipe unsaved edits to prevent ghost data from showing up
        
        // Force the table to redraw with the new limited dataset
        renderTableStructure();
        
        // Clean up the UI
        systemBatchSoInput.value = '';
        systemGetListContainer.style.display = 'none';
    });

    // Allow 'Enter' key to fetch, and 'Shift+Enter' for new line
    systemBatchSoInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            btnFetchSystemList.click();
        }
    });
}
// --- END GET A LIST LOGIC ---

// --- GET LAB ORDERS LOGIC FOR SYSTEM PAGE ---
const btnGetLabOrders = document.getElementById('btnGetLabOrders');
if (btnGetLabOrders) {
    btnGetLabOrders.addEventListener('click', async () => {
        showGlobalLoader("Fetching Lab Orders...");

        const { data: labDevices, error: labErr } = await window.supabaseClient
            .from('carried_in_devices')
            .select('so')
            .eq('in_lab', true);

        if (labErr) {
            hideGlobalLoader();
            alert("Error loading lab devices: " + labErr.message);
            return;
        }

        const soList = (labDevices || []).map(d => String(d.so).trim()).filter(Boolean);
        if (soList.length === 0) {
            hideGlobalLoader();
            alert("No active lab orders found.");
            window.databaseOrders = [];
            window.editedOrders = {};
            renderTableStructure();
            return;
        }

        const data = await fetchAllRecords('orders', 'so', soList);
        hideGlobalLoader();

        if (!data) {
            alert("Error loading order details from database. Please check your connection.");
            return;
        }

        window.databaseOrders = sortSystemOrdersNewestFirst(data || []);
    systemCurrentPage = 0;
        window.editedOrders = {};
        renderTableStructure();
    });
}



function renderTableStructure() {
    const headerRow = document.getElementById('headerRow');
    const filterRow = document.getElementById('filterRow');
    
    headerRow.innerHTML = '';
    filterRow.innerHTML = '';

    // --- Inject Row Number Header ---
    const indexHeader = document.createElement('th');
    indexHeader.textContent = "#";
    indexHeader.style.width = "40px"; 
    headerRow.appendChild(indexHeader);
    
    const indexFilter = document.createElement('th');
    filterRow.appendChild(indexFilter);

    // --- Add empty header cells for the checkbox column ---
        const checkHeader = document.createElement('th');
        
        // NEW: "Select All" checkbox embedded in the header
        checkHeader.innerHTML = `<div style="display: flex; flex-direction: column; align-items: center;"><input type="checkbox" id="selectAllSystemCheckbox" style="margin-bottom: 2px; width: auto;"><span style="font-size: 11px;">Select All</span></div>`;
        headerRow.appendChild(checkHeader);

        // Attach Select All logic (targets ALL loaded database orders)
        checkHeader.querySelector('#selectAllSystemCheckbox').addEventListener('change', (e) => {
            const isChecked = e.target.checked;
            window.databaseOrders.forEach(row => {
                if (isChecked) {
                    window.selectedSystemOrders.add(row.so);
                } else {
                    window.selectedSystemOrders.delete(row.so);
                }
            });
            // Safely redraw the table via the filter engine to preserve any active search views
            runFilters(); 
        });
    
    const checkFilter = document.createElement('th');
    filterRow.appendChild(checkFilter);
    // -------end of Add empty header cells for the checkbox colum------

    window.activeColumns.forEach(colKey => {
        const th = document.createElement('th');
        const displayName = colKey === 'so' ? 'SO' : colKey;
        
        // Wrap the name in a clickable span for sorting
        th.innerHTML = `
            <div class="header-wrapper" style="display: flex; justify-content: center; align-items: center; width: 100%;">
                <span class="sort-header" style="cursor:pointer; font-weight: bold;">${displayName}</span> 
            </div>
        `;
        
        // --- ADD MISSING SORT CLICK EVENT ---
        th.querySelector('.sort-header').addEventListener('click', () => {
            sortColumn(colKey);
        });
        // ------------------------------------
        
        headerRow.appendChild(th);

        // --- NEW EXCEL-STYLE DROPDOWN FILTER ---
        const filterTd = document.createElement('th');
        
        // 1. Create the text input for typing
        const textFilter = document.createElement('input');
        textFilter.type = 'text';
        textFilter.placeholder = 'Search...';
        textFilter.dataset.column = colKey;
        textFilter.style.width = '100%';
        textFilter.style.boxSizing = 'border-box';
        textFilter.style.marginBottom = '2px';
        textFilter.addEventListener('input', runFilters);
        filterTd.appendChild(textFilter);

        // 2. Create the dropdown select
        const filterSelect = document.createElement('select');
        filterSelect.dataset.column = colKey;

        // Add these 3 styling lines:
        filterSelect.style.width = '100%';
        filterSelect.style.boxSizing = 'border-box';
        filterSelect.style.display = 'block';
                
        // Add the default option and Blank option at the top
        filterSelect.innerHTML = `
            <option value="">-- All --</option>
            <option value="[BLANK]">-- Blank --</option>
        `;
        
        // Extract unique values from the database for this specific column
        const uniqueValues = new Set();
        window.databaseOrders.forEach(row => {
            let val = (window.editedOrders[row.so] && window.editedOrders[row.so][colKey] !== undefined) 
                ? window.editedOrders[row.so][colKey] 
                : row[colKey];
            
            if (val !== null && val !== undefined && String(val).trim() !== '') {
                uniqueValues.add(String(val).trim());
            }
        });

        // Sort alphabetically and add them to the dropdown list
        Array.from(uniqueValues).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' })).forEach(val => {
            const opt = document.createElement('option');
            opt.value = val;
            opt.textContent = val;
            filterSelect.appendChild(opt);
        });

        filterSelect.addEventListener('change', runFilters);
        filterTd.appendChild(filterSelect);
        filterRow.appendChild(filterTd);
        // ---------------------------------------
    });

    populateTableRows(window.databaseOrders);
    // Fire resizer
    applyResizableColumns('dataTable', 'sys_cols');

    attachClickMoveLogic('headerRow', window.activeColumns, 'sys_order', renderTableStructure);
}

function renderSystemTablePager(startIdx, endIdx, total, totalPages, page) {
    const pager = document.getElementById('systemTablePager');
    if (!pager) return;
    if (total === 0) {
        pager.style.display = 'none';
        pager.innerHTML = '';
        return;
    }
    pager.style.display = 'flex';
    const sizeSelectHtml =
        '<select id="systemPageSizeSelect" title="Results per page" style="margin-left:6px; padding:3px 6px; font-size:12px; border:1px solid var(--border-color); border-radius:4px; background:var(--bg-color); color:var(--text-color); cursor:pointer;">' +
        [20, 50, 100, 200, 300].map(n => '<option value="' + n + '"' + (SYSTEM_PAGE_SIZE === n ? ' selected' : '') + '>' + n + ' / page</option>').join('') +
        '</select>';
    const btnBase = 'background:#1976d2; color:#ffffff; border:none; border-radius:5px; padding:6px 14px; font-size:13px; font-weight:bold;';
    pager.innerHTML =
        '<button type="button" id="btnSysPrevPage" ' + (page <= 0 ? 'disabled' : '') + ' style="' + btnBase + ' cursor:' + (page <= 0 ? 'not-allowed' : 'pointer') + '; opacity:' + (page <= 0 ? '0.45' : '1') + ';">&larr; Prev</button>' +
        '<span style="display:inline-flex; align-items:center; gap:6px; flex-wrap:wrap; justify-content:center; font-size:13px; font-weight:500; color: var(--text-color, #1e293b); padding:0 4px;">Showing <strong>' + (startIdx + 1) + '–' + endIdx + '</strong> of <strong>' + total + '</strong>' + sizeSelectHtml + ' (Page ' + (page + 1) + ' / ' + totalPages + ')</span>' +
        '<button type="button" id="btnSysNextPage" ' + (page >= totalPages - 1 ? 'disabled' : '') + ' style="' + btnBase + ' cursor:' + (page >= totalPages - 1 ? 'not-allowed' : 'pointer') + '; opacity:' + (page >= totalPages - 1 ? '0.45' : '1') + ';">Next &rarr;</button>';
    document.getElementById('systemPageSizeSelect')?.addEventListener('change', (e) => {
        const next = Number(e.target.value);
        if ([20, 50, 100, 200, 300].includes(next)) {
            SYSTEM_PAGE_SIZE = next;
            systemCurrentPage = 0;
            populateTableRows(lastSystemDisplayData);
            const tc = document.querySelector('#systemPage .table-container');
            if (tc) tc.scrollTop = 0;
        }
    });
    document.getElementById('btnSysPrevPage')?.addEventListener('click', () => {
        if (systemCurrentPage > 0) {
            systemCurrentPage--;
            populateTableRows(lastSystemDisplayData);
            const tc = document.querySelector('#systemPage .table-container');
            if (tc) tc.scrollTop = 0;
        }
    });
    document.getElementById('btnSysNextPage')?.addEventListener('click', () => {
        if (systemCurrentPage < totalPages - 1) {
            systemCurrentPage++;
            populateTableRows(lastSystemDisplayData);
            const tc = document.querySelector('#systemPage .table-container');
            if (tc) tc.scrollTop = 0;
        }
    });
}

function populateTableRows(dataToDisplay) {
    lastSystemDisplayData = Array.isArray(dataToDisplay) ? dataToDisplay : [];
    const total = lastSystemDisplayData.length;
    const totalPages = Math.max(1, Math.ceil(total / SYSTEM_PAGE_SIZE));
    if (systemCurrentPage >= totalPages) systemCurrentPage = 0;
    if (systemCurrentPage < 0) systemCurrentPage = 0;
    const startIdx = systemCurrentPage * SYSTEM_PAGE_SIZE;
    const pageRows = lastSystemDisplayData.slice(startIdx, startIdx + SYSTEM_PAGE_SIZE);
    const endIdx = startIdx + pageRows.length;
    const tbody = document.getElementById('tableBody');
    tbody.innerHTML = '';

    pageRows.forEach((row, index) => { 
        const tr = document.createElement('tr');
        const currentSO = row.so;

        // --- PHASE 2: EXTRACT SLA FLAG ---
        const returnVal = (window.editedOrders[currentSO] && window.editedOrders[currentSO]['return'] !== undefined) 
            ? window.editedOrders[currentSO]['return'] 
            : (row['return'] || '');
        const returnValStr = returnVal ? String(returnVal).toLowerCase() : '';
        // ---------------------------------

        // --- Inject Row Number Cell ---
        const indexTd = document.createElement('td');
        indexTd.textContent = startIdx + index + 1; // True row number across pages
        indexTd.style.textAlign = 'center';
        indexTd.style.fontWeight = 'bold';
        tr.appendChild(indexTd);


        // --- Inject the Checkbox Cell ---
        const checkTd = document.createElement('td');
        checkTd.style.textAlign = 'center';
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.style.width = 'auto'; // Prevent it from stretching
        checkbox.checked = window.selectedSystemOrders.has(currentSO);
        
        checkbox.addEventListener('change', (e) => {
            if (e.target.checked) {
                window.selectedSystemOrders.add(currentSO);
            } else {
                window.selectedSystemOrders.delete(currentSO);
            }
        });
        
        checkTd.appendChild(checkbox);
        tr.appendChild(checkTd);
        // --- end of Inject the Checkbox Cell --

        window.activeColumns.forEach(colKey => {
            const td = document.createElement('td');
            const input = document.createElement('input');
            
            const currentValue = (window.editedOrders[currentSO] && window.editedOrders[currentSO][colKey] !== undefined) 
                ? window.editedOrders[currentSO][colKey] 
                : (row[colKey] || '');

            input.value = currentValue;

//=========This code for "Render priority checkbox and handle role permissions in System table"=========
            if (colKey === 'priority') {
                const userRoleStr = window.currentUser && window.currentUser.role ? window.currentUser.role.toLowerCase() : '';
                const canEditPriority = userRoleStr.includes('admin') || userRoleStr.includes('manager') || userRoleStr.includes('coordinator');
                const isPriorityVal = currentValue === true || currentValue === 'true' || currentValue === 1;

                input.type = 'checkbox';
                input.checked = isPriorityVal;
                input.disabled = !canEditPriority;
                input.style.cursor = canEditPriority ? 'pointer' : 'not-allowed';
                input.style.width = 'auto';
                input.style.transform = 'scale(1.2)';
                td.style.textAlign = 'center';

                if (isPriorityVal) {
                    td.style.backgroundColor = 'rgba(251, 192, 45, 0.15)';
                }

                input.addEventListener('change', (e) => {
                    if (!window.editedOrders[currentSO]) {
                        window.editedOrders[currentSO] = { ...row };
                    }
                    window.editedOrders[currentSO][colKey] = e.target.checked;
                    td.style.backgroundColor = e.target.checked ? 'rgba(251, 192, 45, 0.15)' : '';
                });
            } else if (colKey === 'so') {
                input.readOnly = true; // Protects the primary key from accidental typing
                input.style.cursor = 'pointer';
                input.style.color = 'var(--text-color)'; 
                input.style.textDecoration = 'none';
                input.style.fontWeight = '900';

                // --- PHASE 2: CELL-LEVEL SLA STYLING ---
                if (returnValStr.startsWith('return')) {
                    input.style.backgroundColor = 'rgba(211, 47, 47, 0.2)'; // Light Red
                } else if (returnValStr.startsWith('redo')) {
                    input.style.backgroundColor = 'rgba(245, 124, 0, 0.2)'; // Light Yellowish/Orange
                }
                // ---------------------------------------
                
                input.addEventListener('click', () => {
                    openViewOnlyModal(row); // Opens the ticket!
                });
            } else {
                // Normal typing allowed for all other columns
                input.addEventListener('input', (e) => {
                    if (!window.editedOrders[currentSO]) {
                        window.editedOrders[currentSO] = { ...row };
                    }
                    if (colKey === 'model') {
                        const rawText = String(e.target.value || '').trim();
                        const m = rawText.match(/^(.+?)\s*\(([^)]+)\)\s*$/);
                        if (m) {
                            window.editedOrders[currentSO].model = m[1].trim();
                            window.editedOrders[currentSO].model_version = m[2].trim().toUpperCase();
                        } else {
                            window.editedOrders[currentSO].model = rawText;
                        }
                    } else {
                        window.editedOrders[currentSO][colKey] = e.target.value;
                    }
                });
            }
            // -------------------------------------

            // Show model version inline as normal text inside the model cell (e.g. "UA50CU7000UXEG (CA10)")
            if (colKey === 'model' && row.model_version) {
                const verStr = String(row.model_version || '').trim();
                const baseModel = String(currentValue || '').trim();
                if (verStr && baseModel && !baseModel.includes(`(${verStr})`)) {
                    input.value = `${baseModel} (${verStr})`;
                }
            }

            td.appendChild(input);

            // DATA TYPE: PHONE (Adds a tiny clickable phone icon link if the column is a phone column)
            if ((colKey === 'phone' || colKey === 'phone_2' || colKey === 'phone_3') && currentValue) {
                const dialLink = document.createElement('a');
                dialLink.href = `tel:${currentValue.replace(/\s+/g, '')}`; // Strips spaces out for standard phone app dialing
                dialLink.textContent = '📞';
                dialLink.style.textDecoration = 'none';
                dialLink.style.marginLeft = '4px';
                dialLink.title = "Click to call number";
                td.appendChild(dialLink);
            }

            // Triple click copy (Bulletproof version)
            input.addEventListener('mousedown', (e) => {
                if (e.detail === 3) {
                    e.preventDefault(); // Prevents the browser's default text highlighting interference
                    navigator.clipboard.writeText(e.target.value)
                        .then(() => alert(`Copied to clipboard: "${e.target.value}"`))
                        .catch(err => console.error("Clipboard copy failed: ", err));
                }
            });

            // ACTIVE TRACKING HEADER COMPONENT LINK (Upgraded to look below the table)
            input.addEventListener('focus', (e) => {
                activeInputTarget = e.target; 
                
                const masterSOKey = document.getElementById('masterSOKey');
                const masterHeaderLabel = document.getElementById('masterHeaderLabel');
                const masterValueInput = document.getElementById('masterValueInput');
                const actionButtons = document.getElementById('masterActionButtons'); // NEW

                if (masterSOKey && masterHeaderLabel && masterValueInput) {
                    masterSOKey.textContent = `SO: (${currentSO}) - `;
                    masterHeaderLabel.textContent = `${colKey === 'so' ? 'SO' : colKey}: `;
                    
                    masterValueInput.value = e.target.value;
                    masterValueInput.style.display = 'inline-block';
                    
                    // Show buttons and attach the current SO to the container's memory
                    if (actionButtons) {
                        actionButtons.style.display = 'flex';
                        actionButtons.dataset.activeSo = currentSO; 
                    }
                }
            });

            tr.appendChild(td);
        });
        tbody.appendChild(tr);
    });
    renderSystemTablePager(startIdx, endIdx, total, totalPages, systemCurrentPage);
}

// --- 7. FILTERING SYSTEM ---
function runFilters() {
    const filterSelects = document.querySelectorAll('#filterRow select');
    const filterInputs = document.querySelectorAll('#filterRow input[type="text"]');
    let filteredData = [...window.databaseOrders];

//=========This code for "Support boolean priority filtering in System filters"=========
    // Apply Dropdown Filters First
    filterSelects.forEach(select => {
        const val = select.value;
        const colKey = select.dataset.column;

        if (val === "[BLANK]") {
            filteredData = filteredData.filter(row => {
                const rawVal = (window.editedOrders[row.so] && window.editedOrders[row.so][colKey] !== undefined)
                    ? window.editedOrders[row.so][colKey]
                    : row[colKey];
                if (colKey === 'priority') {
                    return rawVal === null || rawVal === undefined || rawVal === '';
                }
                const cellValue = String(rawVal || '').trim();
                return cellValue === '';
            });
        } else if (val !== "") {
            filteredData = filteredData.filter(row => {
                const rawVal = (window.editedOrders[row.so] && window.editedOrders[row.so][colKey] !== undefined)
                    ? window.editedOrders[row.so][colKey]
                    : row[colKey];
                if (colKey === 'priority') {
                    const isTrue = rawVal === true || rawVal === 'true' || rawVal === 1;
                    return String(isTrue) === val;
                }
                const cellValue = String(rawVal || '');
                return cellValue === val; // Exact match for dropdowns
            });
        }
    });

    // Apply Text Input Filters Second
    filterInputs.forEach(input => {
        const val = input.value.toLowerCase();
        const colKey = input.dataset.column;

        if (val) {
            filteredData = filteredData.filter(row => {
                const rawVal = (window.editedOrders[row.so] && window.editedOrders[row.so][colKey] !== undefined)
                    ? window.editedOrders[row.so][colKey]
                    : row[colKey];
                if (colKey === 'priority') {
                    const isTrue = rawVal === true || rawVal === 'true' || rawVal === 1;
                    return String(isTrue).toLowerCase().includes(val);
                }
                const cellValue = String(rawVal || '');
                return cellValue.toLowerCase().includes(val);
            });
        }
    });

    systemCurrentPage = 0;
    populateTableRows(filteredData);
}

//=========This code for "Sanitize priority field in systemSubmitBtn"=========
// --- 9. INLINE CHANGES SUBMISSION ---
document.getElementById('systemSubmitBtn').addEventListener('click', async () => {
    const recordsToUpdate = Object.values(window.editedOrders).map(record => {
        let cleanRecord = { ...record };
        // Sanitize integer columns to prevent PostgreSQL 400 Bad Request on inline edits
        if (cleanRecord.visit_sequence === "") cleanRecord.visit_sequence = null;
        if (cleanRecord.priority === "") cleanRecord.priority = false;
        return cleanRecord;
    });

    if (recordsToUpdate.length === 0) {
        alert("No changes detected to submit.");
        return;
    }

    // CHANGED: onConflict uses lowercase 'so'
    const { error } = await window.supabaseClient
        .from('orders')
        .upsert(recordsToUpdate, { onConflict: 'so' });

    if (error) {
        alert("Failed to submit updates: " + error.message);
    } else {
        alert("Database successfully synchronized!");
        loadDatabaseData(); 
    }
});

// --- 10. CSV PARSING (WITH PAPAPARSE) ---
document.getElementById('csvUploadBtn').addEventListener('click', () => {
    document.getElementById('csvFileInput').click();
});

document.getElementById('csvFileInput').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = function(evt) {
        const text = evt.target.result;
        processCSVText(text);
    };
    reader.readAsText(file);
});

function processCSVText(text) {
    Papa.parse(text, {
        header: true, 
        skipEmptyLines: true,
        complete: function(results) {
            const data = results.data;
            let newSOsForCC = []; 
            
            data.forEach(csvRow => {
                let rowObj = {};
                
                for (const [csvHeader, csvValue] of Object.entries(csvRow)) {
                    // Clean invisible characters from the CSV header
                    const cleanHeader = csvHeader.replace(/["\r]/g, '').trim();
                    
                    // If the CSV column matches one of our active columns, keep it
                    if (window.ALL_COLUMNS.includes(cleanHeader)) {
                        let finalValue = csvValue ? String(csvValue).trim() : '';
                        
                        // Strip the leading apostrophe from Excel phone numbers so the leading zero stays
                        if (finalValue.startsWith("'")) {
                            finalValue = finalValue.substring(1);
                        }
                        
                        rowObj[cleanHeader] = finalValue;
                    }
                }

                // Stage the row so the Submit button detects it as an edit/addition
                if (rowObj.so) {
                    // Check if it's completely new to the system
                    const existingOrder = window.databaseOrders.find(o => String(o.so) === String(rowObj.so));
                    if (!existingOrder && !window.editedOrders[rowObj.so]) {
                        newSOsForCC.push(rowObj.so);
                    }

                    if (!window.editedOrders[rowObj.so]) window.editedOrders[rowObj.so] = {};
                    window.editedOrders[rowObj.so] = { ...window.editedOrders[rowObj.so], ...rowObj };
                }
            });

            // TRIGGER CALL CENTER if it's a new order and the settings allow it (check settings page)
            if (newSOsForCC.length > 0 && typeof window.pushToCCQueue === 'function') {
                window.pushToCCQueue(newSOsForCC, 'new_order');
            }

            alert("CSV uploaded successfully! Click 'Submit' to sync these orders to the database.");
            renderTableStructure();
            document.getElementById('csvFileInput').value = '';
        },
        error: function(err) {
            alert("Error reading CSV file: " + err.message);
        }
    });
}

// ==============================================================
// BUTTON 1: THE RESTORE ENGINE (Force Overwrites Corrupted Data)
// ==============================================================
document.getElementById('btnRestoreTxt').addEventListener('click', () => {
    document.getElementById('restoreTxtFileInput').click();
});

document.getElementById('restoreTxtFileInput').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = function(evt) {
        const text = evt.target.result;

        Papa.parse(text, {
            header: false,
            delimiter: "\t",
            skipEmptyLines: true,
            complete: function(results) {
                const data = results.data;
                let addedCount = 0;

                data.forEach(rowArray => {
                    let rowObj = {};
                    
                    // Maps strictly to the Master Database Schema, bypassing the translator
                    rowArray.forEach((val, index) => {
                        if (window.ALL_COLUMNS[index]) {
                            rowObj[window.ALL_COLUMNS[index]] = val ? String(val).trim() : '';
                        }
                    });

                    if (rowObj.so) {
                        // ⚠️ NO GUARD HERE: We want this to intentionally overwrite the database!
                        if (!window.editedOrders[rowObj.so]) window.editedOrders[rowObj.so] = {};
                        window.editedOrders[rowObj.so] = { ...window.editedOrders[rowObj.so], ...rowObj };
                        addedCount++;
                        
                        const existingIndex = window.databaseOrders.findIndex(o => String(o.so) === String(rowObj.so));
                        if (existingIndex === -1) window.databaseOrders.unshift(rowObj);
                        else window.databaseOrders[existingIndex] = { ...window.databaseOrders[existingIndex], ...rowObj };
                    }
                });

                if (addedCount > 0) {
                    alert(`${addedCount} order(s) staged from System Backup! Click 'Submit' to force overwrite the database.`);
                    renderTableStructure();
                }
                document.getElementById('restoreTxtFileInput').value = '';
            }
        });
    };
    reader.readAsText(file);
});

// ==============================================================
// BUTTON 2: THE SAMSUNG UPLOAD ENGINE (Protects Live Statuses)
// ==============================================================
document.getElementById('txtUploadBtn').addEventListener('click', () => {
    document.getElementById('txtFileInput').click();
});

document.getElementById('txtFileInput').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = function(evt) {
        const text = evt.target.result;

        Papa.parse(text, {
            header: false,
            delimiter: "\t",
            skipEmptyLines: true,
            complete: async function(results) { 
                const data = results.data;
                let addedCount = 0;

                // --- PHASE 1: GATHER ALL INCOMING SO NUMBERS ---
                const incomingSOs = [];
                data.forEach(rowArray => {
                    const soIndex = window.IMPORT_COLUMNS.indexOf('so');
                    if (soIndex !== -1 && rowArray[soIndex]) {
                        incomingSOs.push(String(rowArray[soIndex]).trim());
                    }
                });

                // --- PHASE 2: QUERY LIVE SUPABASE DATABASE ---
                let liveDbOrders = [];
                if (incomingSOs.length > 0) {
                    showGlobalLoader("Checking live database to protect statuses...");
                    liveDbOrders = await fetchAllRecords('orders', 'so', incomingSOs);
                    hideGlobalLoader();
                }

                // --- PHASE 3: MAP AND PROTECT DATA ---
                data.forEach(rowArray => {
                    let rowObj = {};
                    
                    rowArray.forEach((val, index) => {
                        if (window.IMPORT_COLUMNS[index] && window.IMPORT_COLUMNS[index] !== "") {
                            let finalValue = val ? String(val).trim() : '';
                            if (finalValue.startsWith("'")) finalValue = finalValue.substring(1);
                            rowObj[window.IMPORT_COLUMNS[index]] = finalValue;
                        }
                    });

                    if (rowObj.so) {
                        // LIVE STATUS & ROUTE PROTECTION: Consult Supabase, not the screen
                        const liveMatch = liveDbOrders.find(o => String(o.so) === String(rowObj.so)) || {};

                        if (liveMatch.status && String(liveMatch.status).trim() !== '') {
                            // Keep the existing live status instead of deleting it
                            rowObj.status = liveMatch.status; 
                        }
                        if (liveMatch.rout && String(liveMatch.rout).trim() !== '') {
                            // Keep the existing live route instead of deleting it
                            rowObj.rout = liveMatch.rout; 
                        }
                        if (liveMatch.assigned_tech && String(liveMatch.assigned_tech).trim() !== '') {
                            // Keep the existing assigned technician instead of deleting it
                            rowObj.assigned_tech = liveMatch.assigned_tech; 
                        }
                        if (liveMatch.carried_in_status && String(liveMatch.carried_in_status).trim() !== '') {
                            // Keep the existing carried-in status instead of deleting it
                            rowObj.carried_in_status = liveMatch.carried_in_status;
                        }
                        
                        // Prevents blank TXT cells from wiping historical links in the Order entity
                        const mediaFields = ['img1', 'calls', 'location_link', 'vid1', 'arrived_at', 'left_at'];
                        mediaFields.forEach(field => {
                            if (liveMatch[field] && String(liveMatch[field]).trim() !== '') {
                                rowObj[field] = liveMatch[field];
                            }
                        });
                        // ------------------------------------

                        if (!window.editedOrders[rowObj.so]) window.editedOrders[rowObj.so] = {};
                        window.editedOrders[rowObj.so] = { ...window.editedOrders[rowObj.so], ...rowObj };
                        addedCount++;
                        
                        const existingIndex = window.databaseOrders.findIndex(o => String(o.so) === String(rowObj.so));
                        if (existingIndex === -1) window.databaseOrders.unshift(rowObj);
                        else window.databaseOrders[existingIndex] = { ...window.databaseOrders[existingIndex], ...rowObj };
                    }
                });

                if (addedCount > 0) {
                    alert(`${addedCount} order(s) staged from Samsung file! Click 'Submit' to safely update.`);
                    renderTableStructure(); 
                }
                
                document.getElementById('txtFileInput').value = '';
            },
            error: function(err) {
                alert("Error parsing TXT file: " + err.message);
            }
        });
    };
    reader.readAsText(file);
});

// --- NEW FEATURE: NEW BLANK ORDER ---
document.getElementById('newBlankOrderBtn').addEventListener('click', () => {
    // 1. Force the user to declare the primary key upfront
    const newSO = prompt("Enter the unique Service Order (SO) number for this new blank order:");
    
    if (!newSO || newSO.trim() === '') {
        alert("Action canceled. A unique SO number is required to create a new order.");
        return;
    }

    const cleanSO = newSO.trim();

    // 2. Protect the database by checking if this SO already exists locally
    const existingOrder = window.databaseOrders.find(o => String(o.so) === cleanSO);
    if (existingOrder || window.editedOrders[cleanSO]) {
        alert(`Error: SO "${cleanSO}" already exists in the system. Primary keys must be unique.`);
        return;
    }

//=========This code for "Default priority to false in new blank order"=========
    // 3. Generate a completely blank row mapped to your exact columns
    const blankOrder = { so: cleanSO };
    
    window.ALL_COLUMNS.forEach(col => {
        if (col !== 'so') {
            // Strictly assign null to known integer columns to protect Supabase schema
            blankOrder[col] = (col === 'visit_sequence') ? null : (col === 'priority' ? false : '');
        }
    });

    // 4. Stage it in memory for the final database submission
    window.editedOrders[cleanSO] = { ...blankOrder };
    
    // 5. Inject it at the very top of the visual table
    window.databaseOrders.unshift(blankOrder);
    
    // 6. Redraw the UI
    renderTableStructure();
});

//=========This code for "Add priority sorting logic in sortColumn"=========
function sortColumn(colKey) {
    // Toggle sort direction between ascending and descending
    const currentDir = sortDirection[colKey] === 'asc' ? 'desc' : 'asc';
    sortDirection = { [colKey]: currentDir }; // Reset other tracking, prioritize this one

    window.databaseOrders.sort((a, b) => {
        let valA = (window.editedOrders[a.so] && window.editedOrders[a.so][colKey] !== undefined) ? window.editedOrders[a.so][colKey] : (a[colKey] || '');
        let valB = (window.editedOrders[b.so] && window.editedOrders[b.so][colKey] !== undefined) ? window.editedOrders[b.so][colKey] : (b[colKey] || '');

        // DATA TYPE: PRIORITY (Boolean sorting)
        if (colKey === 'priority') {
            const prioA = (valA === true || valA === 'true' || valA === 1) ? 1 : 0;
            const prioB = (valB === true || valB === 'true' || valB === 1) ? 1 : 0;
            return currentDir === 'asc' ? prioA - prioB : prioB - prioA;
        }

        // 1. DATA TYPE: DAYS (Treat strictly as numbers)
        if (colKey === 'days') {
            return currentDir === 'asc' ? Number(valA) - Number(valB) : Number(valB) - Number(valA);
        }

        // 2. DATA TYPE: DATE (Supports DD-MM-YYYY, DD/MM/YY, and legacy MM.DD.YYYY)
        if (colKey === 'date' && valA && valB) {
            const parseKeDate = (str) => {
                const s = String(str).trim();
                const isDotMdy = s.includes('.');
                const parts = s.split(/[\.\/\-]/);
                if (parts.length !== 3) return 0;
                const d = parseInt(isDotMdy ? parts[1] : parts[0], 10);
                const m = parseInt(isDotMdy ? parts[0] : parts[1], 10) - 1;
                let y = parseInt(parts[2], 10);
                if (isNaN(d) || isNaN(m) || isNaN(y)) return 0;
                if (y < 100) y += 2000;
                return new Date(y, m, d).getTime();
            };
            return currentDir === 'asc' ? parseKeDate(valA) - parseKeDate(valB) : parseKeDate(valB) - parseKeDate(valA);
        }

        // 3. DATA TYPE: DEFAULT TEXT STRINGS
        return currentDir === 'asc' 
            ? String(valA).localeCompare(String(valB)) 
            : String(valB).localeCompare(String(valA));
    });

    populateTableRows(window.databaseOrders);
}

//=========This code for "Support checkbox sync in masterValueInput"=========
// 1. Sync typing from the Master Edit Box back into the active table cell instantly
document.getElementById('masterValueInput').addEventListener('input', (e) => {
    if (activeInputTarget) {
        if (activeInputTarget.type === 'checkbox') {
            const isTrue = e.target.value.toLowerCase() === 'true' || e.target.value === '1';
            activeInputTarget.checked = isTrue;
            activeInputTarget.dispatchEvent(new Event('change', { bubbles: true }));
        } else {
            // Send the value directly to the original cell in the table layout
            activeInputTarget.value = e.target.value;
            
            // Trigger the original cell's internal input event so it saves to the workspace memory
            activeInputTarget.dispatchEvent(new Event('input', { bubbles: true }));
        }
    }
});


// --- SYSTEM PAGE: MASTER ACTION BUTTONS LOGIC ---

// Helper function to format today's date and time for the database
function getCurrentDateTime() {
    const now = new Date();
    const dd = String(now.getDate()).padStart(2, '0');
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const yyyy = now.getFullYear();
    const hh = String(now.getHours()).padStart(2, '0');
    const min = String(now.getMinutes()).padStart(2, '0');
    return { date: `${dd}-${mm}-${yyyy}`, time: `${hh}:${min}` };
}

// --- SEARCH ORDER LOGIC ---
document.getElementById('systemSearchType')?.addEventListener('change', (e) => {
    const inp = document.getElementById('systemSearchSoInput');
    if (inp) {
        inp.placeholder = e.target.value === 'phone' ? 'Enter Phone (+2... or 0...)' : 'Enter SO Number...';
    }
});

document.getElementById('systemSearchSoInput')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
        e.preventDefault();
        document.getElementById('btnSearchOrder').click();
    }
});

document.getElementById('btnSearchOrder').addEventListener('click', async () => {
    const searchType = document.getElementById('systemSearchType')?.value || 'so';
    const rawSearch = document.getElementById('systemSearchSoInput').value.trim();
    if (searchType === 'phone') {
        if (!rawSearch) {
            alert("Please enter a phone number to search.");
            return;
        }
        const cleanPhone = rawSearch.replace(/\s+/g, '');
        if (!cleanPhone.startsWith('+2') && !cleanPhone.startsWith('0')) {
            alert("Phone number must start with +2 or 0.");
            return;
        }
        if (typeof window.searchOrdersByPhone === 'function') {
            await window.searchOrdersByPhone([rawSearch]);
        }
        return;
    }
    const searchInput = document.getElementById('systemSearchSoInput').value.trim();
    if (!searchInput) {
        alert("Please enter an SO number to search.");
        return;
    }

    showGlobalLoader("Locating Order...");

    // 1. Try to find the order in the live edits or main memory first
    let foundOrder = null;
    if (typeof window.editedOrders !== 'undefined' && window.editedOrders[searchInput]) {
        foundOrder = window.editedOrders[searchInput];
    } else if (typeof window.databaseOrders !== 'undefined' && window.databaseOrders.length > 0) {
        foundOrder = window.databaseOrders.find(o => String(o.so) === searchInput);
    }

    // 2. If it's not in memory, ask the database directly
    if (!foundOrder) {
        const { data, error } = await window.supabaseClient
            .from('orders')
            .select('*')
            .eq('so', searchInput)
            .single();
        
        if (data && !error) {
            foundOrder = data;
        }
    }

    hideGlobalLoader();

    if (foundOrder) {
        openViewOnlyModal(foundOrder);
    } else {
        alert(`Order with SO: ${searchInput} does not exist in the system.`);
    }
});

// Action 1: Agree (Coord)
document.getElementById('btnAgreeCoord').addEventListener('click', async () => {
    const activeSo = document.getElementById('systemSearchSoInput').value.trim();
    if (!activeSo) {
        alert("Please enter an SO number in the search box first.");
        return;
    }
    
    // VERIFY DIRECTLY WITH DATABASE
    showGlobalLoader("Verifying Order...");
    const { data: foundOrder, error: fetchErr } = await window.supabaseClient
        .from('orders')
        .select('so, agree_coord, status, assigned_tech') // <-- FETCH REQUIRED STATUSES
        .eq('so', activeSo)
        .single();
    hideGlobalLoader();

    if (fetchErr || !foundOrder) {
        alert(`Cannot apply action: Order SO ${activeSo} not found in the database.`);
        return;
    }

    // --- CHECK IF ALREADY AGREED ---
    if (foundOrder.agree_coord && foundOrder.agree_coord.trim() !== '') {
        alert(`Action blocked: This order was already agreed by ${foundOrder.agree_coord}.`);
        return; // Stops the function here so nothing gets written to the database
    }
    // ------------------------------------

    const { date, time } = getCurrentDateTime();
    window.currentUsername = window.currentUser ? window.currentUser.username : 'Unknown';

    // 1. Prepare history log payload
    const payload = {
        so: activeSo,
        status: foundOrder.status || 'Unknown',
        assigned_by: window.currentUsername,
        agree_coord: window.currentUsername,
        assign_date: date,
        assign_time: time,
        assigned_tech: foundOrder.assigned_tech || '' 
    };

    // 2. Execute history log
    const { error: logError } = await window.supabaseClient.from('repair_log').insert(payload);

    if (logError) {
        alert("Error saving record to log: " + logError.message);
        return;
    }

    // 3. Execute main orders table update!
    const { error: orderError } = await window.supabaseClient.from('orders')
        .update({ agree_coord: window.currentUsername })
        .eq('so', activeSo);

    if (orderError) {
        alert("Log was saved, but error updating main order table: " + orderError.message);
    } else {
        alert(`Sucess : Coordination agreement logged and order updated for SO: ${activeSo}`);
    }
});


// ==========================================
// --- PHASE 4: DYNAMIC EXPORT ENGINE ---
// ==========================================

// Helper: Formats the specific parts string request
function formatParts(row) {
    let partsArray = [];
    for (let i = 1; i <= 5; i++) {
        let part = (row[`part_${i}`] || '').trim();
        let qty = (row[`qty_${i}`] || '').trim();
        // Ignore "EMPTY" strings or actual empty fields
        if (part && part.toUpperCase() !== 'EMPTY') {
            partsArray.push(`${part} ${qty && qty.toUpperCase() !== 'EMPTY' ? qty : ''}`.trim());
        }
    }
    return partsArray.length > 0 ? partsArray.join('| ') + '|' : '';
}

// Reusable text export function for grouped Data
function downloadGroupedVisibleText(tableBodyId, memoryMap, allColsArray, filename) {
    const tableBody = document.getElementById(tableBodyId);
    if (!tableBody || tableBody.children.length === 0) {
        alert("No visible data to export.");
        return;
    }

    // 1. Gather visible SOs from DOM (Bulletproof Method)
    const visibleSOs = Array.from(tableBody.querySelectorAll('tr')).map(tr => {
        // Automatically hunt for the input field that is Read-Only and Bolded (The SO cell)
        const soInput = Array.from(tr.querySelectorAll('input')).find(inp => inp.readOnly === true && inp.style.fontWeight === '900');
        if(soInput) return soInput.value;
        return null;
    }).filter(val => val !== null);

    // 2. Organize data into groupings by Technician
    const groupedData = {};

    visibleSOs.forEach(so => {
        const rowData = memoryMap[so] || window.databaseOrders.find(o => String(o.so) === String(so)) || {};
        
        let tech = (rowData.assigned_tech || '').trim();
        let currentStatus = (rowData.status || '').trim();
        
        // Group under the tech's name ONLY if the status is exactly "Technician"
        if (tech === '' || tech.toUpperCase() === 'EMPTY' || currentStatus !== 'Technician') {
            tech = 'Unassigned';
        }

        if (!groupedData[tech]) groupedData[tech] = [];

        // Build the text line
        let lineCols = [];
        allColsArray.forEach(col => {
            // Exclude specified columns from export
            if (col === 'rout' || col === 'assigned_tech') return; 

            // If it's the start of the parts loop, inject the formatted parts string once
            if (col === 'part_1') {
                lineCols.push(formatParts(rowData));
            } 
            // Skip the rest of the raw part/qty columns since we aggregated them
            else if (col.startsWith('part_') || col.startsWith('qty_')) {
                return; 
            } else {
                lineCols.push(rowData[col] || '');
            }
        });
        
        groupedData[tech].push(lineCols.join('\t'));
    });

    // 3. Construct File Content
    let fileContent = "";
    Object.keys(groupedData).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' })).forEach(tech => {
        fileContent += `${tech}\n--------------------\n`;
        groupedData[tech].forEach(line => {
            fileContent += line + "\n===========================\n";
        });
        fileContent += "\n";
    });

    // 4. Download
    const blob = new Blob([fileContent], { type: "text/plain" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `${filename}_${new Date().getTime()}.txt`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
}

// ==========================================
// --- COLUMN MANAGER ENGINE (DRAG & DROP) ---
// ==========================================
const columnManagerModal = document.getElementById('columnManagerModal');
const columnManagerList = document.getElementById('columnManagerList');
let draggedItem = null;

const btnManageColumns = document.getElementById('btnManageColumns');
if (btnManageColumns) {
    btnManageColumns.addEventListener('click', () => {
        if (!columnManagerList || !columnManagerModal) return;
        columnManagerList.innerHTML = '';
        
        // Combine active and hidden columns to show the full list
        const currentOrder = [...window.activeColumns, ...window.hiddenColumns];
        
        currentOrder.forEach(col => {
            const isSO = col === 'so'; // Protect the primary key!
            
            const li = document.createElement('li');
            li.className = 'col-drag-item';
            li.draggable = true;
            li.dataset.column = col;
            
            const isChecked = window.activeColumns.includes(col) ? 'checked' : '';
            const disableCheck = isSO ? 'disabled title="Cannot hide primary key"' : '';
            
            li.innerHTML = `
                <span class="col-drag-handle">☰</span>
                <input type="checkbox" class="col-visibility-check" style="margin-right: 12px; transform: scale(1.3); cursor: pointer;" ${isChecked} ${disableCheck}>
                <span style="font-weight: bold; cursor: default;">${isSO ? 'SO (Required Database Key)' : col}</span>
            `;
            
            // --- HTML5 Drag & Drop Listeners ---
            li.addEventListener('dragstart', function(e) {
                draggedItem = this;
                setTimeout(() => this.classList.add('dragging'), 0);
            });
            
            li.addEventListener('dragend', function() {
                draggedItem = null;
                this.classList.remove('dragging');
            });
            
            li.addEventListener('dragover', function(e) {
                e.preventDefault(); // Required to allow dropping
                const draggingNode = document.querySelector('.dragging');
                if (!draggingNode) return;
                
                // Find where we are hovering to insert the item
                const siblings = [...columnManagerList.querySelectorAll('.col-drag-item:not(.dragging)')];
                const nextSibling = siblings.find(sibling => {
                    return e.clientY <= sibling.getBoundingClientRect().top + sibling.offsetHeight / 2;
                });
                columnManagerList.insertBefore(draggingNode, nextSibling);
            });

            columnManagerList.appendChild(li);
        });
        
        columnManagerModal.style.display = 'flex';
    });
}

const closeColumnManagerBtn = document.getElementById('closeColumnManagerBtn');
if (closeColumnManagerBtn) {
    closeColumnManagerBtn.addEventListener('click', () => {
        if (columnManagerModal) columnManagerModal.style.display = 'none';
    });
}

// Save and Apply Logic
const saveColumnsBtn = document.getElementById('saveColumnsBtn');
if (saveColumnsBtn) {
    saveColumnsBtn.addEventListener('click', () => {
        const userKey = window.currentUser ? window.currentUser.username : 'guest';
        const newActive = [];
        const newHidden = [];
        
        // Read the physical DOM order from top to bottom
        document.querySelectorAll('.col-drag-item').forEach(li => {
            const colKey = li.dataset.column;
            const isChecked = li.querySelector('.col-visibility-check').checked;
            
            // Force 'so' to always remain active just in case
            if (isChecked || colKey === 'so') {
                newActive.push(colKey);
            } else {
                newHidden.push(colKey);
            }
        });
        
        // Update live memory variables
        window.activeColumns = newActive;
        window.hiddenColumns = newHidden;
        
        // Save to LocalStorage so it remembers on next login
        localStorage.setItem('sys_order_' + userKey, JSON.stringify(window.activeColumns));
        localStorage.setItem('window.hiddenColumns_' + userKey, JSON.stringify(window.hiddenColumns));
        
        // Redraw table and close modal
        renderTableStructure();
        if (columnManagerModal) columnManagerModal.style.display = 'none';
    });
}

// Reset Default Logic
const resetColumnsBtn = document.getElementById('resetColumnsBtn');
if (resetColumnsBtn) {
    resetColumnsBtn.addEventListener('click', () => {
        const userKey = window.currentUser ? window.currentUser.username : 'guest';
        
        // Restore exact factory variables
        window.activeColumns = [...window.ALL_COLUMNS];
        window.hiddenColumns = [];
        
        // Wipe customized storage
        localStorage.setItem('sys_order_' + userKey, JSON.stringify(window.activeColumns));
        localStorage.removeItem('window.hiddenColumns_' + userKey);
        localStorage.removeItem('sys_cols_' + userKey); // Clears customized column widths
        
        renderTableStructure();
        if (columnManagerModal) columnManagerModal.style.display = 'none';
        alert("Layout and columns reset to factory defaults.");
    });
}

// ==========================================
// --- SYSTEM DATE-RANGE EXPORT (MEDIA & DATA ZIP) ---
// ==========================================
function getSystemExportDateRange() {
    const startVal = document.getElementById('systemStartDate')?.value || '';
    const endVal = document.getElementById('systemEndDate')?.value || '';

    if (!startVal || !endVal) {
        alert("Please select both a Start and End date.");
        return null;
    }

    const startTime = new Date(`${startVal}T00:00:00`);
    const endTime = new Date(`${endVal}T23:59:59.999`);
    if (startTime > endTime) {
        alert("Start date cannot be after End date.");
        return null;
    }

    const ddMmYyyyList = [];
    const ordersDateList = [];
    const cur = new Date(`${startVal}T00:00:00`);
    const endDay = new Date(`${endVal}T00:00:00`);

    while (cur <= endDay) {
        const dd = String(cur.getDate()).padStart(2, '0');
        const mm = String(cur.getMonth() + 1).padStart(2, '0');
        const yyyy = cur.getFullYear();
        ddMmYyyyList.push(`${dd}-${mm}-${yyyy}`);
        ordersDateList.push(`${dd}-${mm}-${yyyy}`, `${mm}.${dd}.${yyyy}`, `${mm}/${dd}/${yyyy}`, `${dd}.${mm}.${yyyy}`, `${dd}/${mm}/${yyyy}`);
        cur.setDate(cur.getDate() + 1);
    }

    return {
        startVal,
        endVal,
        startTime,
        endTime,
        startISO: startTime.toISOString(),
        endISO: endTime.toISOString(),
        ddMmYyyyList,
        ordersDateList
    };
}

async function fetchRecordsByTimestampRange(tableName, timestampCol, startISO, endISO) {
    let allData = [];
    let from = 0;
    const step = 999;

    while (true) {
        const { data, error } = await window.supabaseClient
            .from(tableName)
            .select('*')
            .gte(timestampCol, startISO)
            .lte(timestampCol, endISO)
            .range(from, from + step);

        if (error) {
            throw new Error(`${tableName}: ${error.message}`);
        }
        allData = allData.concat(data || []);
        if (!data || data.length <= step) break;
        from += step + 1;
    }
    return allData;
}

const btnSystemDownloadMedia = document.getElementById('btnSystemDownloadMedia');
if (btnSystemDownloadMedia) {
    btnSystemDownloadMedia.addEventListener('click', async () => {
        const range = getSystemExportDateRange();
        if (!range) return;

        showGlobalLoader("");
        const loaderText = document.getElementById('loaderText');
        if (loaderText) {
            loaderText.innerHTML = `
                <div id="sysZipPhaseText" style="margin-bottom: 10px; font-size: 16px;">Scanning media bucket (${range.startVal} to ${range.endVal})...</div>
                <div style="width: 300px; background: rgba(255, 255, 255, 0.2); border-radius: 4px; overflow: hidden; height: 18px; margin: 0 auto; border: 1px solid rgba(255,255,255,0.4);">
                    <div id="sysZipProgressBar" style="width: 0%; background: #4caf50; height: 100%; transition: width 0.2s;"></div>
                </div>
                <div id="sysZipPercentText" style="margin-top: 8px; font-size: 14px; font-weight: normal;">0%</div>
            `;
        }

        const phaseText = document.getElementById('sysZipPhaseText');
        const progressBar = document.getElementById('sysZipProgressBar');
        const percentText = document.getElementById('sysZipPercentText');

        try {
            const { data: allFiles, error: scanError } = await listAllRepairMedia(range.ddMmYyyyList.map(day => day.split('-').reverse().join('-')));
            if (scanError) {
                hideGlobalLoader(); alert('Could not list media: ' + scanError.message); return;
            }

            const matchingFiles = allFiles.filter(f => {
                if (!f.name || f.name === '.emptyFolderPlaceholder') return false;
                const uploadDay = getRepairMediaUploadDay(f);
                return uploadDay && uploadDay >= range.startVal && uploadDay <= range.endVal;
            });

            if (matchingFiles.length === 0) {
                hideGlobalLoader();
                alert(`No accessible media files found between ${range.startVal} and ${range.endVal}. Storage returned ${allFiles.length} files. If files exist in Supabase, check storage SELECT permissions for your signed-in user.`);
                return;
            }

            const zip = new JSZip();
            const folder = zip.folder(`KE_Media_${range.startVal}_to_${range.endVal}`);
            if (phaseText) phaseText.textContent = `Step 1 of 2: Downloading ${matchingFiles.length} file(s)...`;

            const failedFiles = [];
            for (let i = 0; i < matchingFiles.length; i++) {
                const file = matchingFiles[i];
                const { data: fileBlob, error: downloadErr } = await window.supabaseClient
                    .storage
                    .from('repair_media')
                    .download(file.name);

                if (!downloadErr && fileBlob) {
                    folder.file(file.name, fileBlob);
                } else { failedFiles.push(file.name); }

                const phasePercent = Math.round(((i + 1) / matchingFiles.length) * 50);
                if (progressBar) progressBar.style.width = `${phasePercent}%`;
                if (percentText) percentText.textContent = `Downloaded ${i + 1} of ${matchingFiles.length}`;
            }

            if (failedFiles.length) {
                folder.file('DOWNLOAD_ERRORS.txt', failedFiles.join('\n'));
                alert(failedFiles.length + ' media file(s) could not be downloaded. See DOWNLOAD_ERRORS.txt in the ZIP.');
            }
            if (phaseText) phaseText.textContent = 'Step 2 of 2: Compressing files into Zip...';

            const zipContent = await zip.generateAsync({ type: 'blob' }, (metadata) => {
                const totalPercent = 50 + Math.round(metadata.percent / 2);
                if (progressBar) progressBar.style.width = `${totalPercent}%`;
                if (percentText) percentText.textContent = `Zipping: ${Math.round(metadata.percent)}%`;
            });

            hideGlobalLoader();

            const link = document.createElement('a');
            link.href = URL.createObjectURL(zipContent);
            link.download = `KE_Media_${range.startVal}_to_${range.endVal}.zip`;
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
        } catch (err) {
            hideGlobalLoader();
            alert("Failed to download media: " + err.message);
        }
    });
}

const btnSystemDownloadData = document.getElementById('btnSystemDownloadData');
if (btnSystemDownloadData) {
    btnSystemDownloadData.addEventListener('click', async () => {
        const range = getSystemExportDateRange();
        if (!range) return;

        showGlobalLoader(`Exporting System Data (${range.startVal} to ${range.endVal})...`);

        try {
            const [
                ordersRows,
                repairLogRows,
                followUpRows,
                driversLogRows,
                fleetPairingRows,
                carriedInRows,
                inventoryLogRows
            ] = await Promise.all([
                fetchAllRecords('orders', 'date', range.ordersDateList),
                fetchAllRecords('repair_log', 'assign_date', range.ddMmYyyyList),
                fetchRecordsByTimestampRange('follow_up', 'submitted_at', range.startISO, range.endISO),
                fetchAllRecords('drivers_log', 'action_date', range.ddMmYyyyList),
                fetchAllRecords('fleet_pairing', 'date', range.ddMmYyyyList),
                fetchAllRecords('carried_in_devices', 'carried_in_date', range.ddMmYyyyList),
                fetchRecordsByTimestampRange('inventory_log', 'created_at', range.startISO, range.endISO)
            ]);
            const tableResults = [
                { name: 'orders', rows: ordersRows },
                { name: 'repair_log', rows: repairLogRows },
                { name: 'follow_up', rows: followUpRows },
                { name: 'drivers_log', rows: driversLogRows },
                { name: 'fleet_pairing', rows: fleetPairingRows },
                { name: 'carried_in_devices', rows: carriedInRows },
                { name: 'inventory_log', rows: inventoryLogRows }
            ];

            const zip = new JSZip();
            const folder = zip.folder(`KE_Data_${range.startVal}_to_${range.endVal}`);

            tableResults.forEach(({ name, rows }) => {
                const safeRows = (rows && rows.length > 0)
                    ? rows
                    : [{ Info: `No records found in ${name} between ${range.startVal} and ${range.endVal}` }];
                const worksheet = XLSX.utils.json_to_sheet(safeRows);
                const workbook = XLSX.utils.book_new();
                XLSX.utils.book_append_sheet(workbook, worksheet, name.substring(0, 31));
                const xlsxBytes = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' });
                folder.file(`${name}.xlsx`, xlsxBytes);
            });

            const zipContent = await zip.generateAsync({ type: 'blob' });
            hideGlobalLoader();

            const link = document.createElement('a');
            link.href = URL.createObjectURL(zipContent);
            link.download = `KE_System_Data_${range.startVal}_to_${range.endVal}.zip`;
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
        } catch (err) {
            hideGlobalLoader();
            alert("Failed to export system data: " + err.message);
        }
    });
}

// ==========================================
// --- COMPLETE ORDERS WITH RETURN / REDO FLAG REPORT ---
// ==========================================
const rrState = {
    source: 'date_range', // 'date_range' | 'all_time' | 'loaded'
    flag: 'all',          // 'all' | 'return' | 'redo'
    search: '',
    viewMode: window.innerWidth <= 760 ? 'cards' : 'table',
    rawRows: [],
    filteredRows: [],
    prevOrderMap: {},
    sourceLabel: ''
};

function escapeRrHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, ch => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    }[ch]));
}

function isRrCompleteStatus(status) {
    return String(status || '').trim().toLowerCase() === 'complete';
}

function parseRrReturnFlag(rawVal) {
    const raw = String(rawVal || '').trim();
    if (!raw) return null;
    const lower = raw.toLowerCase();
    let kind = 'other';
    if (lower.startsWith('return')) kind = 'return';
    else if (lower.startsWith('redo')) kind = 'redo';
    const soMatch = raw.match(/\b(\d{6,})\b/);
    return {
        kind,
        raw,
        prevSo: soMatch ? soMatch[1] : ''
    };
}

function formatRrPartsPlain(row) {
    const parts = [];
    for (let i = 1; i <= 5; i++) {
        const part = String(row[`part_${i}`] || '').trim();
        const qty = String(row[`qty_${i}`] || '').trim();
        if (part && part.toUpperCase() !== 'EMPTY') {
            parts.push(`${part}${qty && qty.toUpperCase() !== 'EMPTY' ? ` x${qty}` : ''}`);
        }
    }
    return parts.join(', ');
}

function computeRrDaysBetween(currDateStr, prevDateStr) {
    const currMs = parseSystemOrderDateMs(currDateStr);
    const prevMs = parseSystemOrderDateMs(prevDateStr);
    if (!currMs || !prevMs) return null;
    const diffDays = Math.round((currMs - prevMs) / 86400000);
    return Number.isFinite(diffDays) ? diffDays : null;
}

async function fetchAllCompleteReturnOrdersFromDb() {
    let allData = [];
    let from = 0;
    const step = 999;
    while (true) {
        const { data, error } = await window.supabaseClient
            .from('orders')
            .select('*')
            .ilike('status', 'complete')
            .not('return', 'is', null)
            .neq('return', '')
            .range(from, from + step);

        if (error) throw new Error(error.message);
        allData = allData.concat(data || []);
        if (!data || data.length <= step) break;
        from += step + 1;
    }
    return allData;
}

async function loadReturnCompleteReport(sourceOverride = null) {
    if (sourceOverride) rrState.source = sourceOverride;

    const modal = document.getElementById('returnReportModal');
    if (modal) modal.style.display = 'flex';

    updateRrPillStates();

    const container = document.getElementById('returnReportListContainer');
    if (container) {
        container.innerHTML = '<div class="rr-empty">Loading Complete Return / Redo orders...</div>';
    }

    try {
        let candidates = [];

        if (rrState.source === 'loaded') {
            const merged = (window.databaseOrders || []).map(row =>
                (window.editedOrders && window.editedOrders[row.so])
                    ? { ...row, ...window.editedOrders[row.so] }
                    : row
            );
            candidates = merged.filter(row => isRrCompleteStatus(row.status) && parseRrReturnFlag(row.return));
            rrState.sourceLabel = `Loaded System Table (${(window.databaseOrders || []).length} rows scanned)`;
        } else if (rrState.source === 'all_time') {
            showGlobalLoader('Fetching all Complete Return / Redo orders...');
            const rows = await fetchAllCompleteReturnOrdersFromDb();
            hideGlobalLoader();
            candidates = rows.filter(row => isRrCompleteStatus(row.status) && parseRrReturnFlag(row.return));
            rrState.sourceLabel = 'All Time (Database)';
        } else {
            const startVal = document.getElementById('systemStartDate')?.value || '';
            const endVal = document.getElementById('systemEndDate')?.value || '';
            if (!startVal || !endVal) {
                rrState.source = 'all_time';
                updateRrPillStates();
                return loadReturnCompleteReport('all_time');
            }
            const range = getSystemExportDateRange();
            if (!range) {
                if (container) container.innerHTML = '<div class="rr-empty">Please select a valid Start and End date.</div>';
                return;
            }
            showGlobalLoader(`Building Return Report (${range.startVal} to ${range.endVal})...`);
            const rows = [];
            const DATE_CHUNK = 150;
            const step = 999;
            for (let i = 0; i < range.ordersDateList.length; i += DATE_CHUNK) {
                const chunk = range.ordersDateList.slice(i, i + DATE_CHUNK);
                let from = 0;
                while (true) {
                    const { data: page, error: pageErr } = await window.supabaseClient
                        .from('orders')
                        .select('*')
                        .ilike('status', 'complete')
                        .not('return', 'is', null)
                        .neq('return', '')
                        .in('date', chunk)
                        .range(from, from + step);
                    if (pageErr) throw new Error(pageErr.message);
                    if (page && page.length > 0) rows.push(...page);
                    if (!page || page.length <= step) break;
                    from += step + 1;
                }
            }
            hideGlobalLoader();
            candidates = rows.filter(row => isRrCompleteStatus(row.status) && parseRrReturnFlag(row.return));
            rrState.sourceLabel = `Date Range: ${range.startVal} to ${range.endVal}`;
        }

        // Enrich with previous SO details
        const prevSos = [...new Set(
            candidates
                .map(r => parseRrReturnFlag(r.return)?.prevSo)
                .filter(Boolean)
        )];

        const prevOrderMap = {};
        if (prevSos.length > 0) {
            const prevRows = await fetchAllRecords('orders', 'so', prevSos);
            (prevRows || []).forEach(pr => {
                prevOrderMap[String(pr.so)] = pr;
            });
        }
        rrState.prevOrderMap = prevOrderMap;

        rrState.rawRows = sortSystemOrdersNewestFirst(candidates);
        applyReturnReportFilters();
    } catch (err) {
        hideGlobalLoader();
        console.error('Return Report error:', err);
        if (container) {
            container.innerHTML = `<div class="rr-empty">Error loading report: ${escapeRrHtml(err.message)}</div>`;
        }
    }
}

function updateRrPillStates() {
    document.querySelectorAll('.rr-source-pill').forEach(btn => {
        btn.classList.toggle('is-active', btn.dataset.rrSource === rrState.source);
    });
    document.querySelectorAll('.rr-flag-pill').forEach(btn => {
        btn.classList.toggle('is-active', btn.dataset.rrFlag === rrState.flag);
    });
    const btnCards = document.getElementById('btnRrViewCards');
    const btnTable = document.getElementById('btnRrViewTable');
    if (btnCards) btnCards.classList.toggle('is-active', rrState.viewMode === 'cards');
    if (btnTable) btnTable.classList.toggle('is-active', rrState.viewMode === 'table');
}

function applyReturnReportFilters() {
    const query = String(rrState.search || '').trim().toLowerCase();

    rrState.filteredRows = rrState.rawRows.filter(row => {
        const flag = parseRrReturnFlag(row.return);
        if (!flag) return false;
        if (rrState.flag === 'return' && flag.kind !== 'return') return false;
        if (rrState.flag === 'redo' && flag.kind !== 'redo') return false;

        if (!query) return true;
        const haystack = [
            row.so,
            row.return,
            flag.prevSo,
            row.name,
            row.phone,
            row.branch,
            row.rout,
            row.model,
            row.serial,
            row.io,
            row.reason,
            row.remark,
            row.status_comment,
            row.assigned_tech,
            row.complete_tech,
            row.complete_coord,
            row.agree_coord,
            formatRrPartsPlain(row)
        ].map(v => String(v || '').toLowerCase()).join(' ');
        return haystack.includes(query);
    });

    renderReturnReportView();
}

function renderReturnReportView() {
    const rows = rrState.filteredRows;
    const allRows = rrState.rawRows;

    const subtitleEl = document.getElementById('returnReportSubtitle');
    if (subtitleEl) {
        subtitleEl.textContent = `${rrState.sourceLabel} • Generated ${new Date().toLocaleString()}`;
    }

    let returnCount = 0;
    let redoCount = 0;
    let withPartsCount = 0;
    let iwCount = 0;
    let owCount = 0;
    const uniqueSerials = new Set();

    rows.forEach(r => {
        const f = parseRrReturnFlag(r.return);
        if (f?.kind === 'return') returnCount++;
        else if (f?.kind === 'redo') redoCount++;
        if (formatRrPartsPlain(r)) withPartsCount++;
        const io = String(r.io || '').trim().toUpperCase();
        if (io === 'IW' || io === 'LP') iwCount++;
        else if (io === 'OW') owCount++;
        const serial = String(r.serial || '').trim().toUpperCase();
        if (serial && serial !== 'M000') uniqueSerials.add(serial);
    });

    const kpiEl = document.getElementById('returnReportKpis');
    if (kpiEl) {
        kpiEl.innerHTML = `
            <div class="rr-kpi-card">
                <span class="rr-kpi-label">Total Matched</span>
                <span class="rr-kpi-value">${rows.length}</span>
                <span class="rr-kpi-sub">${rows.length !== allRows.length ? `of ${allRows.length} loaded` : 'Complete + Return/Redo'}</span>
            </div>
            <div class="rr-kpi-card is-return">
                <span class="rr-kpi-label">Return (≤90 days)</span>
                <span class="rr-kpi-value" style="color:#c62828;">${returnCount}</span>
                <span class="rr-kpi-sub">${rows.length ? Math.round((returnCount / rows.length) * 100) : 0}% of report</span>
            </div>
            <div class="rr-kpi-card is-redo">
                <span class="rr-kpi-label">Redo (&gt;90 days)</span>
                <span class="rr-kpi-value" style="color:#ef6c00;">${redoCount}</span>
                <span class="rr-kpi-sub">${rows.length ? Math.round((redoCount / rows.length) * 100) : 0}% of report</span>
            </div>
            <div class="rr-kpi-card is-meta">
                <span class="rr-kpi-label">Parts &amp; Devices</span>
                <span class="rr-kpi-value">${withPartsCount} <span style="font-size:13px;font-weight:600;opacity:0.75;">with parts</span></span>
                <span class="rr-kpi-sub">${uniqueSerials.size} unique serials • IW/LP: ${iwCount} • OW: ${owCount}</span>
            </div>
        `;
    }

    const container = document.getElementById('returnReportListContainer');
    if (container) {
        if (rows.length === 0) {
            container.innerHTML = '<div class="rr-empty">No Complete orders match the current Return / Redo filters.</div>';
        } else {
            const hidePhone = typeof hideKECustomerPhones === 'function' && hideKECustomerPhones();

            if (rrState.viewMode === 'cards') {
                container.innerHTML = `<div class="rr-cards">${rows.map((row, idx) => {
                    const flag = parseRrReturnFlag(row.return);
                    const cardClass = flag.kind === 'return' ? 'is-return' : (flag.kind === 'redo' ? 'is-redo' : '');
                    const badgeClass = flag.kind === 'return' ? 'rr-badge-return' : (flag.kind === 'redo' ? 'rr-badge-redo' : 'rr-badge-other');
                    const badgeText = flag.kind === 'return' ? 'RETURN' : (flag.kind === 'redo' ? 'REDO' : 'FLAG');

                    const prevOrder = flag.prevSo ? rrState.prevOrderMap[String(flag.prevSo)] : null;
                    const gapDays = prevOrder ? computeRrDaysBetween(row.date, prevOrder.date) : null;
                    const partsText = formatRrPartsPlain(row);
                    const prevPartsText = prevOrder ? formatRrPartsPlain(prevOrder) : '';
                    const techName = row.complete_tech || row.assigned_tech || '-';
                    const coordName = row.complete_coord || '-';
                    const notes = [row.reason, row.status_comment, row.remark].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i);

                    return `
                        <article class="rr-card ${cardClass}">
                            <div class="rr-card-top">
                                <span class="rr-card-idx">#${idx + 1}</span>
                                <button type="button" class="rr-so-chip" data-rr-open-so="${escapeRrHtml(row.so)}" title="Open ticket details">${escapeRrHtml(row.so)}</button>
                                <span class="rr-badge ${badgeClass}">${badgeText}</span>
                                ${row.io ? `<span class="rr-badge-io">${escapeRrHtml(row.io)}</span>` : ''}
                                ${gapDays !== null ? `<span class="rr-muted" style="margin-left:auto;font-weight:700;">${gapDays}d gap</span>` : ''}
                            </div>

                            <div class="rr-card-device">
                                <span class="rr-mono">${escapeRrHtml(row.model || '-')}</span>
                                ${row.serial ? `<div class="rr-muted rr-mono">${escapeRrHtml(row.serial)}</div>` : ''}
                            </div>

                            <div class="rr-card-meta">
                                <span>📅 <strong>${escapeRrHtml(row.date || '-')}</strong></span>
                                <span>🏢 ${escapeRrHtml(row.branch || '-')}${row.rout ? ` • ${escapeRrHtml(row.rout)}` : ''}</span>
                            </div>

                            <div class="rr-card-meta">
                                <span>👤 <strong>${escapeRrHtml(row.name || '-')}</strong></span>
                                ${!hidePhone && row.phone ? `<span class="rr-mono">📞 ${escapeRrHtml(row.phone)}</span>` : ''}
                            </div>

                            <div class="rr-card-meta">
                                <span>🔧 <strong>${escapeRrHtml(techName)}</strong></span>
                                ${partsText ? `<span>🧩 ${escapeRrHtml(partsText)}</span>` : '<span class="rr-muted">🧩 No parts</span>'}
                            </div>

                            <details class="rr-card-more">
                                <summary>More details (Prev SO, notes, coord)</summary>
                                <div class="rr-card-more-grid">
                                    <div class="rr-card-more-full">
                                        <strong>Previous SO:</strong>
                                        ${flag.prevSo
                                            ? `<button type="button" class="rr-so-link" data-rr-open-so="${escapeRrHtml(flag.prevSo)}">${escapeRrHtml(flag.prevSo)}</button>${prevOrder?.date ? ` <span class="rr-muted">(${escapeRrHtml(prevOrder.date)}${prevOrder.complete_tech || prevOrder.assigned_tech ? ` • ${escapeRrHtml(prevOrder.complete_tech || prevOrder.assigned_tech)}` : ''})</span>` : ''}`
                                            : `<span class="rr-muted">${escapeRrHtml(flag.raw)}</span>`}
                                    </div>
                                    ${prevPartsText ? `<div class="rr-card-more-full"><strong>Prev parts:</strong> ${escapeRrHtml(prevPartsText)}</div>` : ''}
                                    ${row.service_type ? `<div><strong>Service:</strong> ${escapeRrHtml(row.service_type)}</div>` : ''}
                                    <div><strong>Coord:</strong> ${escapeRrHtml(coordName)}</div>
                                    ${row.agree_coord ? `<div><strong>Agreed:</strong> ${escapeRrHtml(row.agree_coord)}</div>` : ''}
                                    ${notes.length ? `<div class="rr-card-more-full"><strong>Notes:</strong> ${escapeRrHtml(notes.join(' | '))}</div>` : ''}
                                </div>
                            </details>
                        </article>
                    `;
                }).join('')}</div>`;
            } else {
                const tableRowsHtml = rows.map((row, idx) => {
                    const flag = parseRrReturnFlag(row.return);
                    const rowClass = flag.kind === 'return' ? 'rr-row-return' : (flag.kind === 'redo' ? 'rr-row-redo' : '');
                    const badgeClass = flag.kind === 'return' ? 'rr-badge-return' : (flag.kind === 'redo' ? 'rr-badge-redo' : 'rr-badge-other');
                    const badgeText = flag.kind === 'return' ? 'RETURN' : (flag.kind === 'redo' ? 'REDO' : 'FLAG');

                    const prevOrder = flag.prevSo ? rrState.prevOrderMap[String(flag.prevSo)] : null;
                    const gapDays = prevOrder ? computeRrDaysBetween(row.date, prevOrder.date) : null;
                    const partsText = formatRrPartsPlain(row);
                    const prevPartsText = prevOrder ? formatRrPartsPlain(prevOrder) : '';

                    const techName = row.complete_tech || row.assigned_tech || '-';
                    const coordName = row.complete_coord || '-';
                    const agreeName = row.agree_coord ? `Agreed: ${row.agree_coord}` : '';

                    const prevHtml = flag.prevSo
                        ? `<div style="margin-top:4px;">Prev: <button type="button" class="rr-so-link" data-rr-open-so="${escapeRrHtml(flag.prevSo)}">${escapeRrHtml(flag.prevSo)}</button>${gapDays !== null ? ` <span class="rr-muted">(${gapDays}d gap)</span>` : ''}</div>${prevOrder ? `<div class="rr-muted">${escapeRrHtml(prevOrder.date || '')}${prevOrder.complete_tech || prevOrder.assigned_tech ? ` • ${escapeRrHtml(prevOrder.complete_tech || prevOrder.assigned_tech)}` : ''}</div>` : ''}${prevPartsText ? `<div class="rr-muted">Prev parts: ${escapeRrHtml(prevPartsText)}</div>` : ''}`
                        : `<div class="rr-muted" style="margin-top:4px;">${escapeRrHtml(flag.raw)}</div>`;

                    const noteLines = [];
                    if (row.reason) noteLines.push(`<div><strong>${escapeRrHtml(row.reason)}</strong></div>`);
                    if (row.status_comment) noteLines.push(`<div>${escapeRrHtml(row.status_comment)}</div>`);
                    if (row.remark && row.remark !== row.status_comment) noteLines.push(`<div class="rr-muted">${escapeRrHtml(row.remark)}</div>`);

                    return `
                        <tr class="${rowClass}">
                            <td style="text-align:center;font-weight:bold;">${idx + 1}</td>
                            <td>
                                <button type="button" class="rr-so-link" data-rr-open-so="${escapeRrHtml(row.so)}">${escapeRrHtml(row.so)}</button>
                                ${row.service_type ? `<div class="rr-muted">${escapeRrHtml(row.service_type)}</div>` : ''}
                            </td>
                            <td>
                                <span class="rr-badge ${badgeClass}">${badgeText}</span>
                                ${prevHtml}
                            </td>
                            <td>
                                <div><strong>${escapeRrHtml(row.date || '-')}</strong></div>
                                <div class="rr-muted">${escapeRrHtml(row.branch || '-')}${row.rout ? ` • ${escapeRrHtml(row.rout)}` : ''}</div>
                            </td>
                            <td>
                                <div><strong>${escapeRrHtml(row.name || '-')}</strong></div>
                                ${!hidePhone && row.phone ? `<div class="rr-muted rr-mono">${escapeRrHtml(row.phone)}</div>` : ''}
                            </td>
                            <td>
                                <div class="rr-mono"><strong>${escapeRrHtml(row.model || '-')}</strong></div>
                                <div class="rr-muted rr-mono">${escapeRrHtml(row.serial || '-')}</div>
                                ${row.io ? `<div style="margin-top:3px;"><span class="rr-badge-io">${escapeRrHtml(row.io)}</span></div>` : ''}
                            </td>
                            <td class="rr-parts">${partsText ? escapeRrHtml(partsText) : '<span class="rr-muted">None</span>'}</td>
                            <td class="rr-notes">${noteLines.length ? noteLines.join('') : '<span class="rr-muted">—</span>'}</td>
                            <td>
                                <div><strong>Tech:</strong> ${escapeRrHtml(techName)}</div>
                                <div class="rr-muted"><strong>Coord:</strong> ${escapeRrHtml(coordName)}</div>
                                ${agreeName ? `<div class="rr-muted">${escapeRrHtml(agreeName)}</div>` : ''}
                            </td>
                        </tr>
                    `;
                }).join('');

                container.innerHTML = `
                    <div class="rr-table-wrap">
                        <table class="rr-table">
                            <thead>
                                <tr>
                                    <th>#</th>
                                    <th>SO</th>
                                    <th>Return / Redo Flag</th>
                                    <th>Date / Branch</th>
                                    <th>Customer</th>
                                    <th>Device / Warranty</th>
                                    <th>Parts Used</th>
                                    <th>Reason / Notes</th>
                                    <th>Tech &amp; Coord</th>
                                </tr>
                            </thead>
                            <tbody>${tableRowsHtml}</tbody>
                        </table>
                    </div>
                `;
            }

            container.querySelectorAll('[data-rr-open-so]').forEach(btn => {
                btn.addEventListener('click', () => {
                    const targetSo = btn.dataset.rrOpenSo;
                    const found =
                        rrState.rawRows.find(o => String(o.so) === String(targetSo)) ||
                        rrState.prevOrderMap[String(targetSo)];
                    if (found && typeof openViewOnlyModal === 'function') {
                        openViewOnlyModal(found);
                    }
                });
            });
        }
    }

    const footerInfo = document.getElementById('returnReportFooterInfo');
    if (footerInfo) {
        footerInfo.textContent = `Showing ${rows.length} order(s) • Click any SO number to inspect full ticket details.`;
    }
}

function exportReturnReportExcel() {
    if (rrState.filteredRows.length === 0) {
        alert('No rows available to export.');
        return;
    }

    const hidePhone = typeof hideKECustomerPhones === 'function' && hideKECustomerPhones();
    const detailRows = rrState.filteredRows.map((row, idx) => {
        const flag = parseRrReturnFlag(row.return);
        const prevOrder = flag?.prevSo ? rrState.prevOrderMap[String(flag.prevSo)] : null;
        const gapDays = prevOrder ? computeRrDaysBetween(row.date, prevOrder.date) : '';
        return {
            '#': idx + 1,
            'SO': row.so || '',
            'Status': row.status || '',
            'Flag Type': flag ? flag.kind.toUpperCase() : '',
            'Return Flag': row.return || '',
            'Previous SO': flag?.prevSo || '',
            'Prev Date': prevOrder?.date || '',
            'Days Gap': gapDays,
            'Prev Tech': prevOrder ? (prevOrder.complete_tech || prevOrder.assigned_tech || '') : '',
            'Prev Parts': prevOrder ? formatRrPartsPlain(prevOrder) : '',
            'Date': row.date || '',
            'Branch': row.branch || '',
            'Route': row.rout || '',
            'Customer': row.name || '',
            'Phone': hidePhone ? '' : (row.phone || ''),
            'Model': row.model || '',
            'Serial': row.serial || '',
            'Warranty (IO)': row.io || '',
            'Service Type': row.service_type || '',
            'Parts Used': formatRrPartsPlain(row),
            'Reason': row.reason || '',
            'Status Comment': row.status_comment || '',
            'Remark': row.remark || '',
            'Complete Tech': row.complete_tech || row.assigned_tech || '',
            'Complete Coord': row.complete_coord || '',
            'Agreed Coord': row.agree_coord || ''
        };
    });

    const returnCount = detailRows.filter(r => r['Flag Type'] === 'RETURN').length;
    const redoCount = detailRows.filter(r => r['Flag Type'] === 'REDO').length;
    const withPartsCount = detailRows.filter(r => r['Parts Used']).length;

    const summaryRows = [
        { Metric: 'Report Title', Value: 'Complete Orders with Return / Redo Flag' },
        { Metric: 'Source', Value: rrState.sourceLabel },
        { Metric: 'Flag Filter', Value: rrState.flag.toUpperCase() },
        { Metric: 'Generated At', Value: new Date().toLocaleString() },
        { Metric: 'Total Orders', Value: detailRows.length },
        { Metric: 'Return (<=90 days)', Value: returnCount },
        { Metric: 'Redo (>90 days)', Value: redoCount },
        { Metric: 'Orders With Parts', Value: withPartsCount }
    ];

    const wb = XLSX.utils.book_new();
    const wsSummary = XLSX.utils.json_to_sheet(summaryRows);
    wsSummary['!cols'] = [{ wch: 24 }, { wch: 42 }];
    XLSX.utils.book_append_sheet(wb, wsSummary, 'Summary');

    const wsDetails = XLSX.utils.json_to_sheet(detailRows);
    wsDetails['!cols'] = [
        { wch: 5 }, { wch: 14 }, { wch: 10 }, { wch: 10 }, { wch: 20 },
        { wch: 14 }, { wch: 12 }, { wch: 10 }, { wch: 16 }, { wch: 24 },
        { wch: 12 }, { wch: 14 }, { wch: 14 }, { wch: 22 }, { wch: 15 },
        { wch: 20 }, { wch: 20 }, { wch: 10 }, { wch: 12 }, { wch: 28 },
        { wch: 20 }, { wch: 28 }, { wch: 28 }, { wch: 16 }, { wch: 16 }, { wch: 16 }
    ];
    XLSX.utils.book_append_sheet(wb, wsDetails, 'Return_Complete_Orders');

    const stamp = new Date().toISOString().slice(0, 10);
    XLSX.writeFile(wb, `KE_Return_Complete_Report_${stamp}.xlsx`);
}

function printReturnReport() {
    if (rrState.filteredRows.length === 0) {
        alert('No rows available to print.');
        return;
    }

    const win = window.open('', '_blank', 'width=1200,height=800');
    if (!win) {
        alert('Please allow popups to open the printable report.');
        return;
    }

    const hidePhone = typeof hideKECustomerPhones === 'function' && hideKECustomerPhones();
    let returnCount = 0;
    let redoCount = 0;
    let withPartsCount = 0;
    rrState.filteredRows.forEach(r => {
        const f = parseRrReturnFlag(r.return);
        if (f?.kind === 'return') returnCount++;
        else if (f?.kind === 'redo') redoCount++;
        if (formatRrPartsPlain(r)) withPartsCount++;
    });

    const rowsHtml = rrState.filteredRows.map((row, idx) => {
        const flag = parseRrReturnFlag(row.return);
        const prevOrder = flag?.prevSo ? rrState.prevOrderMap[String(flag.prevSo)] : null;
        const gapDays = prevOrder ? computeRrDaysBetween(row.date, prevOrder.date) : null;
        const badgeBg = flag.kind === 'return' ? '#c62828' : (flag.kind === 'redo' ? '#ef6c00' : '#546e7a');
        const badgeText = flag.kind === 'return' ? 'RETURN' : (flag.kind === 'redo' ? 'REDO' : 'FLAG');
        return `
            <tr>
                <td style="text-align:center;">${idx + 1}</td>
                <td><strong>${escapeRrHtml(row.so || '')}</strong></td>
                <td>
                    <span class="badge" style="background:${badgeBg};">${badgeText}</span>
                    <div class="sub">${escapeRrHtml(flag.raw)}${gapDays !== null ? ` (${gapDays}d)` : ''}</div>
                    ${prevOrder?.date ? `<div class="sub">Prev date: ${escapeRrHtml(prevOrder.date)}</div>` : ''}
                </td>
                <td>${escapeRrHtml(row.date || '')}<div class="sub">${escapeRrHtml(row.branch || '')}${row.rout ? ` • ${escapeRrHtml(row.rout)}` : ''}</div></td>
                <td>${escapeRrHtml(row.name || '')}${!hidePhone && row.phone ? `<div class="sub">${escapeRrHtml(row.phone)}</div>` : ''}</td>
                <td><strong>${escapeRrHtml(row.model || '')}</strong><div class="sub">${escapeRrHtml(row.serial || '')}${row.io ? ` • ${escapeRrHtml(row.io)}` : ''}</div></td>
                <td>${escapeRrHtml(formatRrPartsPlain(row) || '—')}</td>
                <td>${escapeRrHtml([row.reason, row.status_comment, row.remark].filter(Boolean).join(' | ') || '—')}</td>
                <td>${escapeRrHtml(row.complete_tech || row.assigned_tech || '—')}<div class="sub">Coord: ${escapeRrHtml(row.complete_coord || '—')}</div></td>
            </tr>
        `;
    }).join('');

    win.document.write(`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>Complete Return / Redo Report</title>
<style>
    @page { size: A4 landscape; margin: 12mm; }
    body { font-family: Arial, sans-serif; color: #1f2937; margin: 0; padding: 16px; background: #fff; }
    .header { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 3px solid #c62828; padding-bottom: 10px; margin-bottom: 14px; }
    h1 { margin: 0; font-size: 20px; color: #111827; }
    .meta { font-size: 11px; color: #4b5563; margin-top: 4px; }
    .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 14px; }
    .kpi { border: 1px solid #d1d5db; border-left: 4px solid #1976d2; border-radius: 6px; padding: 8px 12px; }
    .kpi.ret { border-left-color: #c62828; }
    .kpi.redo { border-left-color: #ef6c00; }
    .kpi.parts { border-left-color: #2e7d32; }
    .kpi-lbl { font-size: 10px; text-transform: uppercase; color: #6b7280; font-weight: bold; }
    .kpi-val { font-size: 20px; font-weight: 800; margin-top: 2px; }
    table { width: 100%; border-collapse: collapse; font-size: 10.5px; }
    th { background: #f3f4f6; border: 1px solid #d1d5db; padding: 6px; text-align: left; }
    td { border: 1px solid #e5e7eb; padding: 6px; vertical-align: top; }
    tr:nth-child(even) td { background: #fafafa; }
    .badge { display: inline-block; color: #fff; font-size: 9px; font-weight: bold; padding: 2px 6px; border-radius: 999px; }
    .sub { font-size: 9.5px; color: #4b5563; margin-top: 2px; }
    @media print { .no-print { display: none; } body { padding: 0; } }
</style>
</head>
<body>
    <div class="header">
        <div>
            <h1>Complete Orders with Return / Redo Flag</h1>
            <div class="meta">${escapeRrHtml(rrState.sourceLabel)} • Flag Filter: ${escapeRrHtml(rrState.flag.toUpperCase())} • Generated: ${escapeRrHtml(new Date().toLocaleString())}</div>
        </div>
        <button class="no-print" onclick="window.print()" style="padding:8px 14px;background:#1976d2;color:#fff;border:none;border-radius:5px;font-weight:bold;cursor:pointer;">Print / Save PDF</button>
    </div>
    <div class="kpis">
        <div class="kpi"><div class="kpi-lbl">Total Matched</div><div class="kpi-val">${rrState.filteredRows.length}</div></div>
        <div class="kpi ret"><div class="kpi-lbl">Return (≤90 days)</div><div class="kpi-val" style="color:#c62828;">${returnCount}</div></div>
        <div class="kpi redo"><div class="kpi-lbl">Redo (&gt;90 days)</div><div class="kpi-val" style="color:#ef6c00;">${redoCount}</div></div>
        <div class="kpi parts"><div class="kpi-lbl">Orders With Parts</div><div class="kpi-val" style="color:#2e7d32;">${withPartsCount}</div></div>
    </div>
    <table>
        <thead>
            <tr>
                <th>#</th>
                <th>SO</th>
                <th>Flag / Prev SO</th>
                <th>Date / Branch</th>
                <th>Customer</th>
                <th>Device / Serial</th>
                <th>Parts</th>
                <th>Reason / Notes</th>
                <th>Tech / Coord</th>
            </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
    </table>
</body>
</html>`);
    win.document.close();
}

// Wire up Return Report UI events
document.getElementById('btnReturnCompleteReport')?.addEventListener('click', () => {
    loadReturnCompleteReport();
});

document.getElementById('btnCloseReturnReport')?.addEventListener('click', () => {
    const modal = document.getElementById('returnReportModal');
    if (modal) modal.style.display = 'none';
});

document.getElementById('btnCloseReturnReportFooter')?.addEventListener('click', () => {
    const modal = document.getElementById('returnReportModal');
    if (modal) modal.style.display = 'none';
});

document.querySelectorAll('.rr-source-pill').forEach(btn => {
    btn.addEventListener('click', () => {
        loadReturnCompleteReport(btn.dataset.rrSource);
    });
});

document.querySelectorAll('.rr-flag-pill').forEach(btn => {
    btn.addEventListener('click', () => {
        rrState.flag = btn.dataset.rrFlag;
        updateRrPillStates();
        applyReturnReportFilters();
    });
});

document.getElementById('returnReportSearch')?.addEventListener('input', (e) => {
    rrState.search = e.target.value;
    applyReturnReportFilters();
});

document.getElementById('btnRrViewCards')?.addEventListener('click', () => {
    rrState.viewMode = 'cards';
    updateRrPillStates();
    renderReturnReportView();
});

document.getElementById('btnRrViewTable')?.addEventListener('click', () => {
    rrState.viewMode = 'table';
    updateRrPillStates();
    renderReturnReportView();
});

document.getElementById('btnExportReturnReportExcel')?.addEventListener('click', exportReturnReportExcel);
document.getElementById('btnPrintReturnReport')?.addEventListener('click', printReturnReport);