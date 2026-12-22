// ==========================================
// --- TABLE TOOLS, EXPORTS & BACKUPS ---
// ==========================================

// --- COLUMN RESIZING ENGINE ---
function applyResizableColumns(tableId, storageKey) {
    const table = document.getElementById(tableId);
    if (!table) return;
    
    const headers = table.querySelectorAll('thead tr:first-child th');
    
    // Load previously saved widths for this specific user
    const userStorageKey = `${storageKey}_${currentUser ? currentUser.username : 'guest'}`;
    const savedWidths = JSON.parse(localStorage.getItem(userStorageKey) || '{}');

    headers.forEach((th, index) => {
        // Prevent adding multiple handles if re-rendered
        if (th.querySelector('.resizer')) return;

        // Use the text content as a unique key (e.g., 'SO', 'assigned_tech')
        const colKey = th.textContent.trim() || `col_${index}`;

        // Apply saved width if it exists
        if (savedWidths[colKey]) {
            th.style.width = savedWidths[colKey];
        } else if (!th.style.width) {
            // Default width if none exists
            th.style.width = '120px'; 
        }

        const resizer = document.createElement('div');
        resizer.classList.add('resizer');
        th.appendChild(resizer);

        let startX, startWidth;

        resizer.addEventListener('mousedown', (e) => {
            startX = e.pageX;
            startWidth = th.offsetWidth;
            resizer.classList.add('resizing');

            const mouseMoveHandler = (e) => {
                const newWidth = Math.max(30, startWidth + (e.pageX - startX)); // 30px minimum width
                th.style.width = `${newWidth}px`;
            };

            const mouseUpHandler = () => {
                document.removeEventListener('mousemove', mouseMoveHandler);
                document.removeEventListener('mouseup', mouseUpHandler);
                resizer.classList.remove('resizing');

                // Save to local storage on release
                savedWidths[colKey] = th.style.width;
                localStorage.setItem(userStorageKey, JSON.stringify(savedWidths));
            };

            document.addEventListener('mousemove', mouseMoveHandler);
            document.addEventListener('mouseup', mouseUpHandler);
        });
    });
}

// ==========================================
// --- PHASE 1: EXCEL DATA-ENTRY ENGINE ---
// ==========================================

let isSelecting = false;
let selectedInputs = new Set();

// Mouse selection tracking
document.addEventListener('mousedown', (e) => {
    if (e.target.tagName === 'INPUT' && e.target.closest('td')) {
        isSelecting = true;
        selectedInputs.forEach(input => input.classList.remove('selected-cell'));
        selectedInputs.clear();
        e.target.classList.add('selected-cell');
        selectedInputs.add(e.target);
    } else {
        // Clear selection if clicking outside
        selectedInputs.forEach(input => input.classList.remove('selected-cell'));
        selectedInputs.clear();
    }
});

document.addEventListener('mouseover', (e) => {
    if (isSelecting && e.target.tagName === 'INPUT' && e.target.closest('td')) {
        e.target.classList.add('selected-cell');
        selectedInputs.add(e.target);
    }
});

document.addEventListener('mouseup', () => {
    isSelecting = false;
});

// Paste Interceptor
document.addEventListener('paste', (e) => {
    const targetInput = e.target;
    if (targetInput.tagName !== 'INPUT' || !targetInput.closest('td')) return;

    const pasteData = (e.clipboardData || window.clipboardData).getData('text');
    
    // SCENARIO A: Mass Fill (Multiple highlighted cells + Single word pasted)
    const isSingleWord = !pasteData.includes('\n') && !pasteData.includes('\t');
    if (selectedInputs.size > 1 && isSingleWord) {
        e.preventDefault();
        selectedInputs.forEach(input => {
            input.value = pasteData;
            input.dispatchEvent(new Event('input', { bubbles: true })); // Trigger staging memory
        });
        return;
    }

    // SCENARIO B: Column Auto-Flow (Pasting multiple rows of data from Excel)
    if (pasteData.includes('\n')) {
        e.preventDefault();
        const rowsToPaste = pasteData.split(/\r?\n/).filter(r => r !== ''); // Clean empty trailing rows
        
        const startTd = targetInput.closest('td');
        const startTr = startTd.closest('tr');
        const cellIndex = Array.from(startTr.children).indexOf(startTd);
        
        let currentRow = startTr;
        
        rowsToPaste.forEach(pastedValue => {
            if (currentRow) {
                const targetCell = currentRow.children[cellIndex];
                if (targetCell) {
                    const inputField = targetCell.querySelector('input');
                    if (inputField) {
                        inputField.value = pastedValue.trim();
                        inputField.dispatchEvent(new Event('input', { bubbles: true })); // Trigger memory
                    }
                }
                currentRow = currentRow.nextElementSibling; // Move to the row below
            }
        });
    }
});

// ==========================================
// --- PHASE 2: CLICK-TO-MOVE ARROWS ---
// ==========================================

function attachClickMoveLogic(headerRowId, colArray, storageKey, renderCallback) {
    const headerRow = document.getElementById(headerRowId);
    const headers = Array.from(headerRow.querySelectorAll('th')); 
    const skipCount = (headerRowId === 'headerRow' || headerRowId === 'assignHeaderRow') ? 2 : 0; // Skip number and checkbox column
    
    headers.slice(skipCount).forEach((th, i) => {
        const index = i; // Map to the exact array index
        const leftBtn = th.querySelector('.left-arrow');
        const rightBtn = th.querySelector('.right-arrow');
        
        if (!leftBtn || !rightBtn) return;

        th.addEventListener('click', (e) => {
            // Ignore clicks on inner elements so sorting and resizing still work normally
            if (e.target.classList.contains('sort-header') || e.target.classList.contains('delete-col-btn') || e.target.classList.contains('move-arrow') || e.target.classList.contains('resizer')) {
                return; 
            }

            const isActive = th.classList.contains('move-active');

            // Turn off all other headers
            document.querySelectorAll('.move-arrow').forEach(btn => btn.style.display = 'none');
            document.querySelectorAll('th.move-active').forEach(activeTh => activeTh.classList.remove('move-active'));

            // Turn this one on if it wasn't already open
            if (!isActive) {
                th.classList.add('move-active');
                leftBtn.style.display = 'inline-block';
                rightBtn.style.display = 'inline-block';
            }
        });

        leftBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            if (index > 0) {
                const temp = colArray[index];
                colArray[index] = colArray[index - 1];
                colArray[index - 1] = temp;
                saveAndRender();
            }
        });

        rightBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            if (index < colArray.length - 1) {
                const temp = colArray[index];
                colArray[index] = colArray[index + 1];
                colArray[index + 1] = temp;
                saveAndRender();
            }
        });

        function saveAndRender() {
            const userKey = currentUser ? currentUser.username : 'guest';
            localStorage.setItem(storageKey + '_' + userKey, JSON.stringify(colArray));
            renderCallback();
        }
    });
}

// Global click to dismiss the arrows if you click outside the headers
document.addEventListener('click', (e) => {
    if (!e.target.closest('th')) {
        document.querySelectorAll('.move-arrow').forEach(btn => btn.style.display = 'none');
        document.querySelectorAll('th.move-active').forEach(activeTh => activeTh.classList.remove('move-active'));
    }
});

// Bind System Export
document.getElementById('btnDownloadVisibleSystem').addEventListener('click', () => {
    downloadGroupedVisibleText('tableBody', editedOrders, ALL_COLUMNS, 'System_Visible_Export');
});

// --- EXCEL EXPORT FOR SYSTEM PAGE ---
document.getElementById('btnDownloadExcelSystem').addEventListener('click', () => {
    const tableBody = document.getElementById('tableBody');
    if (!tableBody || tableBody.children.length === 0) {
        alert("No visible data to export.");
        return;
    }

    // 2. Gather visible SOs from the DOM
    const visibleSOs = Array.from(tableBody.querySelectorAll('tr')).map(tr => {
        const soInput = Array.from(tr.querySelectorAll('input')).find(inp => inp.readOnly === true && inp.style.fontWeight === '900');
        if (soInput) return soInput.value;
        return null;
    }).filter(val => val !== null);

    if (visibleSOs.length === 0) {
        alert("No valid orders found to export.");
        return;
    }

    showGlobalLoader("Generating Excel File...");

    // 3. Reconstruct the data matching the exact columns currently visible on screen
    const excelData = visibleSOs.map(so => {
        const rowData = editedOrders[so] || databaseOrders.find(o => String(o.so) === String(so)) || {};
        let cleanRow = {};
        
        activeColumns.forEach(col => {
            cleanRow[col] = rowData[col] || '';
        });
        
        return cleanRow;
    });

    // 4. Generate and download the Excel file using SheetJS
    try {
        const worksheet = XLSX.utils.json_to_sheet(excelData);
        const workbook = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(workbook, worksheet, "Visible_Orders");
        
        // Create a neat filename with the date
        const dateStr = new Date().toISOString().split('T')[0];
        XLSX.writeFile(workbook, `System_Orders_${dateStr}.xlsx`);
    } catch (error) {
        alert("An error occurred while generating the Excel file: " + error.message);
    }
    
    hideGlobalLoader();
});





// ==========================================
// --- FULL SYSTEM BACKUP ENGINE ---
// ==========================================

function generateSystemBackupData() {
    // Combine the live database with any active edits on the screen
    return databaseOrders.map(row => {
        const activeRow = { ...row, ...(editedOrders[row.so] || {}) };
        let cleanRow = {};
        // Strictly force the data to map to ALL_COLUMNS to guarantee restore compatibility
        ALL_COLUMNS.forEach(col => {
            cleanRow[col] = activeRow[col] || '';
        });
        return cleanRow;
    });
}


document.getElementById('btnBackupCsv').addEventListener('click', () => {
    const data = generateSystemBackupData();
    if (data.length === 0) return alert("No data available to backup.");
    
    // Generates a perfect Excel CSV with Headers
    const csv = Papa.unparse(data);
    
    // --- FIXED: Added the UTF-8 BOM ('\uFEFF') so Excel reads Arabic correctly ---
    const blob = new Blob(['\uFEFF' + csv], { type: "text/csv;charset=utf-8;" });
    
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `System_Full_Backup_${new Date().getTime()}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
});

document.getElementById('btnBackupTxt').addEventListener('click', () => {
    const data = generateSystemBackupData();
    if (data.length === 0) return alert("No data available to backup.");
    
    // Generates a Tab-Separated TXT file with NO headers (Strict upload compatibility)
    let fileContent = "";
    data.forEach(row => {
        const rowString = ALL_COLUMNS.map(col => row[col]).join('\t');
        fileContent += rowString + "\n";
    });

    const blob = new Blob([fileContent], { type: "text/plain" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `System_Full_Backup_${new Date().getTime()}.txt`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
});
