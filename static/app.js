// Global State
let map;
let markers = [];
let allStations = [];
let currentStationId = null;
let userLocation = { lat: 23.2599, lng: 77.4126 }; // Default to Bhopal
let refreshInterval;
let currentUser = null;

// Initialize
document.addEventListener('DOMContentLoaded', () => {
    initMap();
    fetchStations();
    loadUser(); // Load user profile
    
    // Auto-refresh every 30 seconds
    refreshInterval = setInterval(() => {
        if (document.getElementById('map-page').classList.contains('active')) {
            fetchStations(false); // background fetch
        } else if (document.getElementById('station-detail-page').classList.contains('active')) {
            fetchStationDetail(currentStationId, false);
        }
    }, 30000);
});

// Auto-Load User
async function loadUser() {
    const vnum = localStorage.getItem('vehicleNumber');
    if (vnum) {
        document.getElementById('book-vehicle').value = vnum;
        document.getElementById('lookup-vehicle').value = vnum;
        try {
            const res = await fetch(`/api/users/${vnum}`);
            if (res.ok) {
                const user = await res.json();
                currentUser = user;
                if(document.getElementById('book-name')) document.getElementById('book-name').value = user.name;
                if(user.current_battery) document.getElementById('current-battery').value = user.current_battery;
                if(user.max_range) document.getElementById('car-range').value = user.max_range;
            }
        } catch(e) {}
    }
}

// Auto-Sync User
async function syncUser() {
    const vnum = document.getElementById('book-vehicle').value || localStorage.getItem('vehicleNumber');
    const name = document.getElementById('book-name').value || 'Guest';
    const batt = document.getElementById('current-battery').value;
    const range = document.getElementById('car-range').value;
    
    if(!vnum) return;
    localStorage.setItem('vehicleNumber', vnum);
    
    const payload = { vehicle_number: vnum, name: name };
    if(batt) payload.current_battery = parseFloat(batt);
    if(range) payload.max_range = parseFloat(range);

    try {
        await fetch('/api/users/update', {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify(payload)
        });
    } catch(e) {}
}

// Routing simulation
function showPage(pageId) {
    document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
    document.getElementById(pageId).classList.add('active');
    
    // Nav active state
    document.querySelectorAll('.nav-links a').forEach(a => {
        a.classList.remove('active');
        if(a.getAttribute('onclick').includes(pageId)) a.classList.add('active');
    });

    if(pageId === 'map-page' && map) {
        setTimeout(() => map.invalidateSize(), 100);
    }
}

// Map Initialization
function initMap() {
    map = L.map('map').setView([userLocation.lat, userLocation.lng], 12);
    
    // Light map theme (Voyager)
    L.tileLayer('https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png', {
        attribution: '&copy; OpenStreetMap contributors &copy; CARTO',
        subdomains: 'abcd',
        maxZoom: 20
    }).addTo(map);

    // Try getting user's actual location
    if ("geolocation" in navigator) {
        navigator.geolocation.getCurrentPosition(position => {
            userLocation.lat = position.coords.latitude;
            userLocation.lng = position.coords.longitude;
            map.setView([userLocation.lat, userLocation.lng], 13);
            
            // Add user marker
            L.circleMarker([userLocation.lat, userLocation.lng], {
                radius: 8, fillColor: "#457b9d", color: "#fff", weight: 2, opacity: 1, fillOpacity: 0.8
            }).addTo(map).bindPopup("You are here");
            
            fetchStations(); // re-fetch to sort by distance
        }, () => {
            console.log("Geolocation denied, using default");
        });
    }
}

// Distance Helper (Haversine)
function getDistance(lat1, lon1, lat2, lon2) {
    const R = 6371; // km
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a = Math.sin(dLat/2) * Math.sin(dLat/2) +
              Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
              Math.sin(dLon/2) * Math.sin(dLon/2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
    return R * c;
}

// Calculate Wait Time using Queueing Formula W = λ / (μ(μ-λ))
function calcWaitTime(lambda, mu) {
    if (mu <= lambda) return 120; // 2 hours max wait cap
    let wHours = lambda / (mu * (mu - lambda));
    return Math.round(wHours * 60); // in minutes
}

// Fetch and render stations
async function fetchStations(showSkeleton = true) {
    if (showSkeleton) {
        document.getElementById('stations-list').innerHTML = `
            <div class="skeleton-card"></div><div class="skeleton-card"></div>
        `;
    }

    try {
        const res = await fetch('/api/stations');
        const data = await res.json();
        
        // Calculate dynamic properties
        allStations = data.map(st => {
            if(!st.is_active) return null;
            st.distance = getDistance(userLocation.lat, userLocation.lng, st.lat, st.lng);
            st.waitTime = calcWaitTime(st.arrival_rate, st.service_rate);
            
            let normDist = Math.max(st.distance, 0.1);
            let normWait = Math.max(st.waitTime, 1);
            let ratio = st.available_slots / st.total_slots;
            
            st.score = (0.4 * (1/normDist)) + (0.3 * ratio) + (0.3 * (1/normWait));
            return st;
        }).filter(Boolean);

        // Sort by smart score descending
        allStations.sort((a, b) => b.score - a.score);

        renderStationsList();
        updateMapMarkers();
    } catch (error) {
        console.error("Error fetching stations", error);
        showToast("Failed to load stations", "error");
    }
}

function renderStationsList() {
    const list = document.getElementById('stations-list');
    list.innerHTML = '';
    
    allStations.forEach((st, index) => {
        const div = document.createElement('div');
        div.className = 'station-card';
        div.onclick = () => openStationDetail(st.id);
        
        let colorClass = st.available_slots > 2 ? 'accent-green' : (st.available_slots > 0 ? 'warning' : 'danger');
        
        div.innerHTML = `
            <h3>${index + 1}. ${st.name}</h3>
            <div class="st-meta">
                <span>${st.distance.toFixed(1)} km</span>
                <span style="color: var(--${colorClass}); font-weight: 600;">
                    ${st.available_slots}/${st.total_slots} Slots
                </span>
            </div>
            <div class="smart-score">Smart Score: ${(st.score * 100).toFixed(0)}</div>
        `;
        list.appendChild(div);
    });
}

function updateMapMarkers() {
    // Clear old markers
    markers.forEach(m => map.removeLayer(m));
    markers = [];

    allStations.forEach(st => {
        let color = 'red';
        if (st.available_slots > 2) color = 'green';
        else if (st.available_slots > 0) color = 'yellow';

        const icon = L.divIcon({
            className: `custom-marker marker-${color}`,
            iconSize: [24, 24]
        });

        const marker = L.marker([st.lat, st.lng], {icon}).addTo(map);
        
        const popupContent = `
            <div style="background:#fff; color:#2d3436; padding:10px; border-radius:8px; text-align:center;">
                <h4 style="margin:0 0 5px 0; color:#457b9d;">${st.name}</h4>
                <p style="margin:0 0 8px 0; font-weight:bold;">Available: ${st.available_slots}</p>
                <button onclick="openStationDetail(${st.id})" 
                        style="background:#81b29a;color:#fff;border:none;padding:6px 12px;cursor:pointer;border-radius:6px;width:100%;">
                    View Details
                </button>
            </div>
        `;
        
        marker.bindPopup(popupContent);
        markers.push(marker);
    });
}

// Station Details
async function openStationDetail(id) {
    currentStationId = id;
    showPage('station-detail-page');
    await fetchStationDetail(id, true);
}

async function fetchStationDetail(id, fullUpdate = true) {
    try {
        const res = await fetch(`/api/stations/${id}`);
        const st = await res.json();
        
        const priceRes = await fetch(`/api/price/${id}`);
        const priceData = await priceRes.json();

        // Populate detail view
        document.getElementById('detail-name').innerText = st.name;
        document.getElementById('detail-slots').innerText = `${st.available_slots}/${st.total_slots}`;
        
        let wTime = calcWaitTime(st.arrival_rate, st.service_rate);
        document.getElementById('detail-wait').innerText = `${wTime} mins`;
        
        let priceStr = `$${priceData.price.toFixed(2)}/kWh`;
        if(priceData.peak) priceStr += ' (Peak Surge)';
        document.getElementById('detail-price').innerText = priceStr;
        if(priceData.peak) document.getElementById('detail-price').style.color = 'var(--danger)';
        else document.getElementById('detail-price').style.color = 'var(--accent-blue)';

        // Occupancy bar
        let percent = ((st.total_slots - st.available_slots) / st.total_slots) * 100;
        document.getElementById('detail-occupancy-fill').style.width = `${percent}%`;

        // Slot Grid
        if (fullUpdate) {
            const grid = document.getElementById('detail-slot-grid');
            grid.innerHTML = '';
            for(let i=0; i<st.total_slots; i++) {
                let div = document.createElement('div');
                let isFree = i < st.available_slots;
                div.className = `slot-box ${isFree ? 'slot-free' : 'slot-booked'}`;
                div.innerText = i + 1;
                grid.appendChild(div);
            }
        }

        // populate chargers in booking form
        let chargerSelect = document.getElementById('book-charger');
        chargerSelect.innerHTML = '';
        st.charger_types.split(',').forEach(c => {
            let opt = document.createElement('option');
            opt.value = c; opt.innerText = c;
            chargerSelect.appendChild(opt);
        });

        document.getElementById('book-station-id').value = st.id;
        document.getElementById('booking-station-name').innerText = st.name;

    } catch (e) {
        console.error(e);
        showToast("Error loading details", "error");
    }
}

// Range Safety Check
function checkRange() {
    syncUser(); // Auto-update user profile with battery data
    
    const batt = parseFloat(document.getElementById('current-battery').value);
    const maxRange = parseFloat(document.getElementById('car-range').value);
    const alertDiv = document.getElementById('range-alert');
    
    if(!batt || !maxRange) {
        showToast("Enter battery and range", "error");
        return;
    }

    const currentRange = (batt / 100) * maxRange;
    const st = allStations.find(s => s.id == currentStationId);
    
    alertDiv.classList.remove('hidden', 'red', 'green');
    
    if(currentRange < st.distance * 1.2) { // 20% safety margin
        alertDiv.classList.add('red');
        alertDiv.innerText = `⚠️ Danger! You can drive ~${currentRange.toFixed(1)}km but station is ${st.distance.toFixed(1)}km away.`;
    } else {
        alertDiv.classList.add('green');
        alertDiv.innerText = `✅ Safe to travel! You will reach with ~${(currentRange - st.distance).toFixed(1)}km range left.`;
    }
}

function showBookingForm() {
    showPage('booking-page');
}

// Booking submission
async function submitBooking(e) {
    e.preventDefault();
    syncUser(); // Auto-update user profile during booking
    
    const payload = {
        station_id: document.getElementById('book-station-id').value,
        name: document.getElementById('book-name').value,
        vehicle_number: document.getElementById('book-vehicle').value,
        charger_preference: document.getElementById('book-charger').value,
        time_slot: document.getElementById('book-time').value
    };

    try {
        const res = await fetch('/api/book', {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify(payload)
        });
        
        const data = await res.json();
        if(res.ok) {
            showToast("Booking Successful!", "success");
            showConfirmation(data.booking_id, payload.time_slot);
            // Save vehicle number to local storage for future visits
            localStorage.setItem('vehicleNumber', payload.vehicle_number);
        } else {
            showToast(data.error, "error");
        }
    } catch (e) {
        showToast("Network Error", "error");
    }
}

function showConfirmation(bookingId, timeSlot) {
    showPage('confirmation-page');
    document.getElementById('conf-id').innerText = bookingId;
    document.getElementById('conf-station').innerText = document.getElementById('booking-station-name').innerText;
    document.getElementById('conf-time').innerText = timeSlot;

    // Simulate countdown (dummy logic)
    let mins = 30; let secs = 0;
    if(timeSlot === '+1h') mins = 60;
    
    let timerEl = document.getElementById('timer');
    clearInterval(window.bookingTimer);
    window.bookingTimer = setInterval(() => {
        if(secs === 0) { mins--; secs = 59; } else { secs--; }
        if(mins < 0) { clearInterval(window.bookingTimer); timerEl.innerText = "Slot Ready!"; return; }
        timerEl.innerText = `${mins.toString().padStart(2,'0')}:${secs.toString().padStart(2,'0')}`;
    }, 1000);
}

// My Bookings
async function lookupBookings() {
    const vnum = document.getElementById('lookup-vehicle').value;
    if(!vnum) return;
    
    // Save to local storage
    localStorage.setItem('vehicleNumber', vnum);

    try {
        const res = await fetch(`/api/bookings/${vnum}`);
        const bookings = await res.json();
        
        const list = document.getElementById('bookings-list');
        list.innerHTML = '';

        if(bookings.length === 0) {
            list.innerHTML = '<p>No bookings found.</p>';
            return;
        }

        bookings.forEach(b => {
            const card = document.createElement('div');
            card.className = 'booking-card';
            card.innerHTML = `
                <h3>${b.station_name}</h3>
                <p><strong>ID:</strong> ${b.booking_id}</p>
                <p><strong>Time:</strong> ${b.time_slot}</p>
                <p><strong>Status:</strong> ${b.status}</p>
                ${b.status === 'Upcoming' ? `<button class="cancel-btn" onclick="cancelBooking('${b.booking_id}')">Cancel Booking</button>` : ''}
            `;
            list.appendChild(card);
        });

    } catch(e) {
        showToast("Error fetching bookings", "error");
    }
}

async function cancelBooking(bookingId) {
    if(!confirm('Are you sure you want to cancel this booking?')) return;
    
    try {
        const res = await fetch(`/api/bookings/${bookingId}`, { method: 'DELETE' });
        if(res.ok) {
            showToast("Booking cancelled", "success");
            lookupBookings();
        }
    } catch(e) {
        showToast("Error cancelling", "error");
    }
}

// Admin
function checkAdmin() {
    const pwd = document.getElementById('admin-pwd').value;
    if(pwd === 'admin123') {
        document.getElementById('admin-login').classList.add('hidden');
        document.getElementById('admin-dashboard').classList.remove('hidden');
        loadAdminStats();
    } else {
        showToast("Invalid Admin Password", "error");
    }
}

async function loadAdminStats() {
    const stationsRes = await fetch('/api/stations');
    const stations = await stationsRes.json();
    
    const tbody = document.getElementById('admin-stations-tbody');
    tbody.innerHTML = '';
    
    stations.forEach(st => {
        let tr = document.createElement('tr');
        tr.innerHTML = `
            <td>${st.name}</td>
            <td>${st.available_slots}/${st.total_slots}</td>
            <td>${st.is_active ? '<span style="color:var(--accent-green);font-weight:bold;">Active</span>' : '<span style="color:var(--danger);font-weight:bold;">Inactive</span>'}</td>
            <td><button onclick="toggleStation(${st.id})" style="padding:6px 12px;font-size:0.8rem">Toggle</button></td>
        `;
        tbody.appendChild(tr);
    });

    // Load Chart
    const statsRes = await fetch('/api/admin/stats');
    const stats = await statsRes.json();
    
    const ctx = document.getElementById('bookingsChart').getContext('2d');
    if(window.myChart) window.myChart.destroy();
    
    window.myChart = new Chart(ctx, {
        type: 'bar',
        data: {
            labels: stats.map(s => s.name),
            datasets: [{
                label: 'Total Bookings',
                data: stats.map(s => s.booking_count),
                backgroundColor: '#81b29a'
            }]
        },
        options: {
            scales: { y: { beginAtZero: true } },
            plugins: { legend: { labels: { color: '#2d3436' } } }
        }
    });
}

async function toggleStation(id) {
    await fetch(`/api/admin/stations/${id}/toggle`, { method: 'POST' });
    loadAdminStats();
}

async function addStation(e) {
    e.preventDefault();
    const payload = {
        name: document.getElementById('new-st-name').value,
        lat: parseFloat(document.getElementById('new-st-lat').value),
        lng: parseFloat(document.getElementById('new-st-lng').value),
        total_slots: parseInt(document.getElementById('new-st-slots').value),
        charger_types: document.getElementById('new-st-chargers').value
    };

    await fetch('/api/admin/stations', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(payload)
    });
    
    showToast("Station Added", "success");
    e.target.reset();
    loadAdminStats();
}

// Toast
function showToast(message, type = 'info') {
    const container = document.getElementById('toast-container');
    const toast = document.createElement('div');
    toast.className = 'toast';
    if(type === 'error') toast.style.borderLeftColor = 'var(--danger)';
    if(type === 'success') toast.style.borderLeftColor = 'var(--accent-green)';
    toast.innerText = message;
    
    container.appendChild(toast);
    setTimeout(() => { toast.remove(); }, 3000);
}
