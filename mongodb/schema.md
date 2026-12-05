# MongoDB Room Inventory Schema

Collection: `rooms` (Database: `smart_hotel_cloud`)
Source Dataset: `mongodb/dataset.json` (`27` rooms across `9` properties: Hotels, Inns, Heritage Hotels)

## Document Shape

```json
{
  "hotelId": "HTL-CHN-01",
  "hotelName": "AetherStay Shoreline ECR & OMR",
  "stayCategory": "Hotel",
  "zone": "South Zone",
  "city": "Chennai",
  "area": "ECR & Neelankarai",
  "landmark": "ECR Beachfront (400m) • Tidel Park OMR (12 min)",
  "roomId": "RM-204",
  "roomType": "Deluxe",
  "roomCapacity": 2,
  "pricesPerNight": 142,
  "pricePerNight": 142,
  "effectivePricePerNight": 142,
  "roomStatus": "Available",
  "housekeepingStatus": "Inspected",
  "facilities": ["Wi-Fi", "AC", "Ocean View", "Balcony", "Breakfast Included", "Smart TV"],
  "floor": 2,
  "title": "Bay of Bengal Breeze Deluxe",
  "description": "Private sea-breeze veranda overlooking ECR palms with South Indian & continental breakfast.",
  "bookedRanges": [
    {
      "reservationId": "RES-202611-1002",
      "checkInDate": "2026-11-27",
      "checkOutDate": "2026-11-30",
      "bookingStatus": "Confirmed"
    }
  ],
  "version": 1,
  "updatedAt": "2026-11-25T10:00:00.000Z"
}
```

## Indexes

- `{ hotelId: 1, roomId: 1 }` (Unique compound key)
- `{ zone: 1, city: 1, stayCategory: 1 }` (Zone & category filter)
- `{ hotelId: 1, roomStatus: 1, roomType: 1, pricesPerNight: 1 }` (Inventory search)
- `{ facilities: 1 }` (Facility multi-filter)
