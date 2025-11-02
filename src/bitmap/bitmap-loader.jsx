// 0-907k : unvalidated, not a source of truth! there are still discrepancies in this data! always DYOR
/// bitmap on-chain index (OCI) module with post-840k addition (0-906,999.bitmap)

const pages = Array(9).fill(0);

const allPages = [
    'https://ordinals.com/content/01bba6c58af39d7f199aa2bceeaaba1ba91b23d2663bc4ef079a4b5e442dbf74i0',
    'https://ordinals.com/content/bb01dfa977a5cd0ee6e900f1d1f896b5ec4b1e3c7b18f09c952f25af6591809fi0',
    'https://ordinals.com/content/bb02e94f3062facf6aa2e47eeed348d017fd31c97614170dddb58fc59da304efi0',
    'https://ordinals.com/content/bb037ec98e6700e8415f95d1f5ca1fe1ba23a3f0c5cb7284d877e9ac418d0d32i0',
    'https://ordinals.com/content/bb9438f4345f223c6f4f92adf6db12a82c45d1724019ecd7b6af4fcc3f5786cei0',
    'https://ordinals.com/content/bb0542d4606a9e7eb4f31051e91f7696040db06ca1383dff98505618c34d7df7i0',
    'https://ordinals.com/content/bb06a4dffba42b6b513ddee452b40a67688562be4a1345127e4d57269e6b2ab6i0',
    'https://ordinals.com/content/bb076934c1c22007b315dd1dc0f8c4a2f9d52f348320cfbadc7c0bd99eaa5e18i0',
    'https://ordinals.com/content/bb986a1208380ec7db8df55a01c88c73a581069a51b5a2eb2734b41ba10b65c2i0',
    'https://ordinals.com/content/b907b51a239e3a37f29f8222fb274f828c6ebf7b93ce501a55b7171daaa75758i0'
]

// ?origin= query param to set URL beginnings, like https://ordinals.com
const url = new URL(import.meta.url);
const params = new URLSearchParams(url.search);
let originParam = params.get('origin');

// for local testing;
/////// originParam = 'https://ordinals.com'

async function fillPage(page) {
    // console.log('fill page ' + page)
    if (page === 9) {
        let data = await fetch((originParam || '') + allPages[page]).then(r => r.json())
        // console.log(data.deltaEncodedSats.length)

        satIndicesPage9 = data.satIndexMap

        const fullSats = []
        data.deltaEncodedSats.forEach((sat, i) => {
            if (i === 0) {
                fullSats.push(parseInt(sat))
            } else {
                fullSats.push(parseInt(fullSats[i-1]) + parseInt(sat))
            }
        })

        pages[page] = fullSats

    } else {
        let data = await fetch((originParam || '') + allPages[page]).then(r => r.text())

        // fix for inconsistent (page 2 & 3) formatting (due to different mime types accident)
        if (page === 2 || page === 3) {
            data = '[' + data + ']'
            data = JSON.parse(data)
            data = [data.slice(0, 99999), data.slice(100000, 199999)]
        } else {
            try {
                data = JSON.parse(data.replaceAll('\\n  ', ''))
            } catch (e) {}
            try {
                data = JSON.parse(data.replaceAll('  ', ''))
            } catch (e) {}
        }

        // rebuild full sat numbers from deltas
        const fullSats = []
        data[0].forEach((sat, i) => {
            if (i === 0) {
                fullSats.push(parseInt(sat))
            } else {
                fullSats.push(parseInt(fullSats[i-1]) + parseInt(sat))
            }
        })

        // put them back into correct order
        let filledArray = Array(100000).fill(0);
        data[1].forEach((index, i) => {
            filledArray[index] = fullSats[i]
        })

        // page of sats is cached in the pages array
        pages[page] = filledArray
    }

}

export async function getBitmapSat(bitmapNumber) {

    if (bitmapNumber < 0) {
        console.error('getBitmapSat: number is below 0!')
    } else if (bitmapNumber > 907000) {
        console.error('getBitmapSat: number is above 906,999!')
    }

    // determine which page this bitmap is in

    let page
    if (bitmapNumber >= 840000 && bitmapNumber < 907000) {
        page = 9
    } else {
        page = Math.floor(bitmapNumber / 100000)
    }


    // if the page has not yet been fetched and cached, then get it
    if (!pages[page]) {
        await fillPage(page)
    }

    if (bitmapNumber >= 840000) {
        // console.log('num: ' + pages[page][bitmapNumber - 840000])
        return pages[page][bitmapNumber - 840000]
    } else {
        return pages[page][bitmapNumber % 100000]
    }


        async function getBitmapInscriptionId(bitmapNumber) {
            const sat = await getBitmapSat(bitmapNumber);
            console.log(`Fetching inscription ID for sat number ${sat}`);
            const id = await fetch(`${BASE_URL}/r/sat/${sat}/at/0`).then(r => r.json());
            return id.id;
        }

        async function getInscriptionDetails(inscriptionId) {
            const url = `${BASE_URL}/r/inscription/${inscriptionId}`;
            console.log(`Fetching inscription details from ${url}`);
            const response = await fetch(url).then(r => r.json());
            return response;
        }

        async function getChildrenInscriptions(inscriptionId) {
            const children = [];
            let page = 0;
            while (true) {
                const url = page === 0 ? `${BASE_URL}/r/children/${inscriptionId}` : `${BASE_URL}/r/children/${inscriptionId}/${page}`;
                console.log(`Fetching children inscriptions from ${url}`);
                const response = await fetch(url).then(r => r.json());
                if (!response.ids || response.ids.length === 0) break;
                children.push(...response.ids);
                if (!response.more) break;
                page++;
            }
            return children;
        }

        async function getBlockInfo(blockHeight) {
            const url = `${BASE_URL}/r/blockinfo/${blockHeight}`;
            console.log(`Fetching block info from ${url}`);
            const response = await fetch(url).then(r => {
                if (!r.ok) {
                    throw new Error('Block info not available');
                }
                return r.json();
            });
            return response;
        }

        async function fetchInscriptionContent(inscriptionId) {
            const url = `${BASE_URL}/content/${inscriptionId}`;
            console.log(`Fetching content from ${url}`);
            const response = await fetch(url).then(r => r.text());
            return response.trim();
        }

        /**
         * Validates a child inscription as a parcel
         * @param {string} childId - The ID of the child inscription
         * @param {number} parentId - The bitmap number of the parent
         * @param {number} [txCount] - The transaction count from the block info (optional for block 0)
         * @returns {object|false} - The valid parcel object or false if invalid
         */
        async function isValidParcel(childId, parentId, txCount) {
            const content = await fetchInscriptionContent(childId);
            console.log(`Validating parcel content for ${childId}: ${content}`);
            const parts = content.split('.');
            if (parts.length !== 3 || parts[2] !== 'bitmap') return false;
            const [parcelNumber, blockNumber] = parts;
            if (blockNumber !== parentId.toString()) return false;
            const parcelNum = parseInt(parcelNumber, 10);
            if (isNaN(parcelNum) || parcelNum < 0 || (txCount !== undefined && parcelNum >= txCount)) return false;
            return { id: childId, content: content };
        }

        async function searchBitmap(event) {
            event.preventDefault();
            const searchInput = document.getElementById('searchInput').value;
            document.getElementById('loading').style.display = 'block';

            try {
                const bitmapNumber = parseInt(searchInput, 10);
                console.log(`Searching for bitmap number ${bitmapNumber}`);
                const inscriptionId = await getBitmapInscriptionId(bitmapNumber);
                const inscriptionDetails = await getInscriptionDetails(inscriptionId);

                // Validate bitmap inscription content
                const content = await fetchInscriptionContent(inscriptionId);
                if (!content.includes(bitmapNumber.toString())) {
                    throw new Error('Invalid bitmap content');
                }

                let txCount;
                if (bitmapNumber !== 0) {
                    // Get block info to validate parcels (skip for block 0)
                    try {
                        const blockInfo = await getBlockInfo(bitmapNumber);
                        txCount = blockInfo.transaction_count;
                    } catch (error) {
                        console.warn('Block info not available for bitmap number 0');
                    }
                }

                // Get and validate children as parcels
                const childrenInscriptions = await getChildrenInscriptions(inscriptionId);
                console.log('Fetched children inscriptions:', childrenInscriptions);
                const validParcels = [];
                const parcelTimestamps = {};

                // Optimize by fetching all inscription details in parallel
                const validationPromises = childrenInscriptions.map(async (childId) => {
                    const validParcel = await isValidParcel(childId, bitmapNumber, txCount);
                    if (validParcel) {
                        const parcelNumber = validParcel.content.split('.')[0];
                        const childInscriptionDetails = await getInscriptionDetails(validParcel.id);

                        // Tie-breaking logic: Use block height and then inscription ID order
                        if (!parcelTimestamps[parcelNumber] ||
                            childInscriptionDetails.height < parcelTimestamps[parcelNumber].height ||
                            (childInscriptionDetails.height === parcelTimestamps[parcelNumber].height &&
                                childInscriptionDetails.id < parcelTimestamps[parcelNumber].id)) {
                            parcelTimestamps[parcelNumber] = { ...validParcel, height: childInscriptionDetails.height };
                        }
                    } else {
                        console.log(`Invalid parcel: ${childId}`);
                    }
                });

                await Promise.all(validationPromises);

                for (const parcelNumber in parcelTimestamps) {
                    validParcels.push(parcelTimestamps[parcelNumber]);
                }

                const resultJson = {
                    bitmapNumber: bitmapNumber,
                    inscriptionId: inscriptionId,
                    validParcels: validParcels,
                    allChildren: childrenInscriptions 
                };

                // Display the results
                document.getElementById('bitmapInfoPre').textContent = JSON.stringify(resultJson, null, 2);

                // Log the JSON result
                console.log('Bitmap Result JSON:', JSON.stringify(resultJson, null, 2));
            } catch (error) {
                document.getElementById('bitmapInfoPre').textContent = 'Error retrieving bitmap information.';
                console.error('Error:', error);
            } finally {
                document.getElementById('loading').style.display = 'none';
            }
        }

        document.getElementById('searchForm').addEventListener('submit', searchBitmap);

}

