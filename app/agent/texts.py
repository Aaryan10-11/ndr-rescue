"""
Every sentence the agent can send, in four languages. The AI never writes to customers,
so nothing here can turn into a promise of a refund, a discount or free delivery.
Chats saved in the database refer to these names, so do not rename them.
"""

TEXTS = {
    "en": {
        "days": ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"],
        "months": ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
        "slots": {
            "morning": "morning",
            "afternoon": "afternoon",
            "evening": "evening",
        },
        "hello": "Hi {name}, this is Dellivery about your {brand} order ({item}).",
        "stopHint": "Reply STOP to stop these messages.",
        "opening": {
            "CUSTOMER_NOT_REACHABLE": (
                "We tried to deliver but could not reach you. Which day and time suits you: morning, "
                "afternoon or evening?"
            ),
            "ADDRESS_ISSUE": (
                "Our courier could not find your address. Please send the correct address: house number and "
                "street, a landmark, and the 6-digit pincode."
            ),
            "FUTURE_DELIVERY_REQUESTED": (
                "You asked for delivery on another day. Which day and time suits you: morning, afternoon or "
                "evening?"
            ),
            "CUSTOMER_REFUSED": (
                "Our courier noted that the order was not accepted. Do you still want it? If yes, tell us a "
                "day and time. If not, we can send it back."
            ),
            "COD_NOT_READY": (
                "The cash payment of ₹{amount} was not ready. Would you like to pay online instead? If you "
                "prefer cash, tell us a day and time to come again."
            ),
        },
        "askSlot": "What time on {when} suits you: morning, afternoon or evening?",
        "booked": "Done. Your delivery is booked for {when}. Please keep your phone reachable.",
        "alreadyBooked": (
            "Your delivery is booked for {when}. If you need a change, tell me and I will pass it to our "
            "team."
        ),
        "problem": {
            "sunday": "We do not deliver on Sundays.",
            "past": "That day has already passed.",
            "too_far": "We can only book up to 3 days ahead.",
            "slot_over": "It is too late for that time today.",
        },
        "nearest": "The closest day we can come is {when}.",
        "confirmHead": "Please check:",
        "confirmTail": "Is this correct? Reply YES to confirm, or tell me what to change.",
        "lineAddress": "Address: {address}",
        "linePrepaid": "Payment: online instead of cash. You will get a payment link.",
        "lineWhen": "Delivery: {when}",
        "badPincode": "{pincode} is not a valid pincode. Please send the 6-digit pincode.",
        "notServiceable": (
            "Sorry, we do not deliver to pincode {pincode}. Please send another pincode or address if you "
            "have one."
        ),
        "askWhen": "Which day and time should we deliver: morning, afternoon or evening?",
        "askDate": "Which day should we deliver? We can come within the next 3 days, except Sunday.",
        "askAddress": (
            "Please send the correct address: house number and street, a landmark, and the 6-digit pincode."
        ),
        "askLine1": "Please send the house or flat number and the street.",
        "askLandmark": "What is a landmark near your address?",
        "askPincode": "What is the 6-digit pincode?",
        "askKeepOrReturn": "Do you still want this order? Reply YES to get it delivered, or NO to send it back.",
        "confirmReturn": (
            "Understood. Shall I cancel the delivery and send the order back? This cannot be undone. Reply "
            "YES to confirm, or tell me a day if you still want it."
        ),
        "addressSaved": "Thank you, your address is updated.",
        "prepaidSaved": "Your order is switched to online payment. You will get a payment link.",
        "returnBooked": "Done. The delivery is cancelled and the order is going back to the seller. Thank you.",
        "alreadyReturned": (
            "This order is already going back to the seller. If that is a problem, tell me and I will pass it "
            "to our team."
        ),
        "noPromise": (
            "I cannot offer or promise any discount, refund or free delivery. I can book your delivery or "
            "send the order back."
        ),
        "offTopic": "I can only help with this delivery.",
        "closePolitely": (
            "Sorry for the trouble. I will not take more of your time. If you need help with this order, "
            "reply here and our team will assist you."
        ),
        "optedOut": "You have been opted out. We will not message you again.",
        "handoff": "I am passing this to our team. A person will help you here soon.",
        "changeToDesk": (
            "This order is already processed, so I cannot change it myself. I have passed your request to our "
            "team."
        ),
        "stillSaving": (
            "Thank you, I have noted this. Our system is slow right now. I will confirm here as soon as it is "
            "saved."
        ),
        "unclear": "Sorry, I did not understand that.",
        "reminder": "A quick reminder about your delivery.",
    },
    "hinglish": {
        "days": ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"],
        "months": ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
        "slots": {
            "morning": "subah",
            "afternoon": "dopahar",
            "evening": "shaam",
        },
        "hello": "Hi {name}, Dellivery se message hai, aapke {brand} order ({item}) ke baare mein.",
        "stopHint": "Messages band karne ke liye STOP likhein.",
        "opening": {
            "CUSTOMER_NOT_REACHABLE": (
                "Humne delivery try ki par aapse contact nahi ho paya. Kis din aur kis time aayein: subah, "
                "dopahar ya shaam?"
            ),
            "ADDRESS_ISSUE": (
                "Courier ko aapka address nahi mila. Please sahi address bhejiye: ghar ka number aur street, "
                "landmark, aur 6-digit pincode."
            ),
            "FUTURE_DELIVERY_REQUESTED": (
                "Aapne kisi aur din delivery maangi thi. Kis din aur kis time aayein: subah, dopahar ya "
                "shaam?"
            ),
            "CUSTOMER_REFUSED": (
                "Courier ke mutabik order accept nahi hua. Kya aapko ye order chahiye? Agar haan, toh din aur "
                "time bataiye. Agar nahi, toh hum ise wapas bhej denge."
            ),
            "COD_NOT_READY": (
                "₹{amount} cash ready nahi tha. Kya aap online payment karna chahenge? Cash hi dena ho toh "
                "din aur time bataiye, hum phir aayenge."
            ),
        },
        "askSlot": "{when} ko kis time aayein: subah, dopahar ya shaam?",
        "booked": "Ho gaya. Aapki delivery {when} ke liye book hai. Please phone paas rakhiye.",
        "alreadyBooked": (
            "Aapki delivery {when} ke liye book hai. Kuch badalna ho toh bataiye, main team ko bata dunga."
        ),
        "problem": {
            "sunday": "Hum Sunday ko delivery nahi karte.",
            "past": "Wo din nikal chuka hai.",
            "too_far": "Hum sirf agle 3 din tak ki booking kar sakte hain.",
            "slot_over": "Aaj us time ke liye ab der ho chuki hai.",
        },
        "nearest": "Sabse paas ka din {when} hai.",
        "confirmHead": "Please check kijiye:",
        "confirmTail": "Kya ye sahi hai? Confirm karne ke liye HAAN likhein, ya bataiye kya badalna hai.",
        "lineAddress": "Address: {address}",
        "linePrepaid": "Payment: cash ki jagah online. Aapko payment link milega.",
        "lineWhen": "Delivery: {when}",
        "badPincode": "{pincode} sahi pincode nahi hai. Please 6-digit pincode bhejiye.",
        "notServiceable": (
            "Sorry, pincode {pincode} par hum delivery nahi karte. Koi aur pincode ya address ho toh bhejiye."
        ),
        "askWhen": "Kis din aur kis time delivery karein: subah, dopahar ya shaam?",
        "askDate": "Kis din delivery karein? Hum agle 3 din mein aa sakte hain, Sunday chhod kar.",
        "askAddress": "Please sahi address bhejiye: ghar ka number aur street, landmark, aur 6-digit pincode.",
        "askLine1": "Please ghar ya flat number aur street bhejiye.",
        "askLandmark": "Aapke address ke paas landmark kya hai?",
        "askPincode": "6-digit pincode kya hai?",
        "askKeepOrReturn": (
            "Kya aapko ye order chahiye? Delivery ke liye HAAN likhein, wapas bhejne ke liye NAHI likhein."
        ),
        "confirmReturn": (
            "Theek hai. Kya main delivery cancel karke order wapas bhej doon? Ye baad mein badla nahi ja "
            "sakta. Confirm karne ke liye HAAN likhein, ya order chahiye toh din bataiye."
        ),
        "addressSaved": "Thank you, aapka address update ho gaya.",
        "prepaidSaved": "Aapka order online payment par badal diya gaya hai. Aapko payment link milega.",
        "returnBooked": "Ho gaya. Delivery cancel hai aur order seller ko wapas ja raha hai. Thank you.",
        "alreadyReturned": (
            "Ye order pehle hi seller ko wapas ja raha hai. Koi problem ho toh bataiye, main team ko bata "
            "dunga."
        ),
        "noPromise": (
            "Main discount, refund ya free delivery ka vaada nahi kar sakta. Main delivery book kar sakta "
            "hoon ya order wapas bhej sakta hoon."
        ),
        "offTopic": "Main sirf is delivery mein madad kar sakta hoon.",
        "closePolitely": (
            "Pareshani ke liye sorry. Main aapka aur time nahi lunga. Is order mein madad chahiye ho toh "
            "yahan reply kijiye, hamari team madad karegi."
        ),
        "optedOut": "Aapke liye messages band kar diye gaye hain. Hum aapko dobara message nahi karenge.",
        "handoff": "Main ye hamari team ko de raha hoon. Koi jaldi hi yahan aapki madad karega.",
        "changeToDesk": (
            "Ye order process ho chuka hai, isliye main ise khud nahi badal sakta. Aapki request team ko de "
            "di hai."
        ),
        "stillSaving": "Thank you, maine note kar liya. System abhi slow hai. Save hote hi yahan confirm karunga.",
        "unclear": "Sorry, main samajh nahi paya.",
        "reminder": "Aapki delivery ke baare mein ek reminder.",
    },
    "hi": {
        "days": ["सोमवार", "मंगलवार", "बुधवार", "गुरुवार", "शुक्रवार", "शनिवार", "रविवार"],
        "months": [
            "जनवरी", "फ़रवरी", "मार्च", "अप्रैल", "मई", "जून", "जुलाई", "अगस्त", "सितंबर", "अक्टूबर", "नवंबर",
            "दिसंबर",
        ],  # fmt: skip
        "slots": {
            "morning": "सुबह",
            "afternoon": "दोपहर",
            "evening": "शाम",
        },
        "hello": "नमस्ते {name}, यह Dellivery की ओर से आपके {brand} ऑर्डर ({item}) के बारे में संदेश है।",
        "stopHint": "संदेश बंद करने के लिए STOP लिखें।",
        "opening": {
            "CUSTOMER_NOT_REACHABLE": (
                "हमने डिलीवरी की कोशिश की, पर आपसे संपर्क नहीं हो पाया। किस दिन और किस समय आएँ: सुबह, दोपहर "
                "या शाम?"
            ),
            "ADDRESS_ISSUE": (
                "कूरियर को आपका पता नहीं मिला। कृपया सही पता भेजें: घर का नंबर और गली, लैंडमार्क, और 6 अंकों "
                "का पिनकोड।"
            ),
            "FUTURE_DELIVERY_REQUESTED": (
                "आपने किसी और दिन डिलीवरी माँगी थी। किस दिन और किस समय आएँ: सुबह, दोपहर या शाम?"
            ),
            "CUSTOMER_REFUSED": (
                "कूरियर के अनुसार ऑर्डर स्वीकार नहीं किया गया। क्या आपको यह ऑर्डर चाहिए? अगर हाँ, तो दिन और "
                "समय बताएँ। अगर नहीं, तो हम इसे वापस भेज देंगे।"
            ),
            "COD_NOT_READY": (
                "₹{amount} नकद तैयार नहीं था। क्या आप ऑनलाइन भुगतान करना चाहेंगे? नकद ही देना हो तो दिन और "
                "समय बताएँ, हम फिर आएँगे।"
            ),
        },
        "askSlot": "{when} को किस समय आएँ: सुबह, दोपहर या शाम?",
        "booked": "हो गया। आपकी डिलीवरी {when} के लिए बुक है। कृपया फ़ोन पास रखें।",
        "alreadyBooked": "आपकी डिलीवरी {when} के लिए बुक है। कुछ बदलना हो तो बताएँ, मैं टीम को बता दूँगा।",
        "problem": {
            "sunday": "हम रविवार को डिलीवरी नहीं करते।",
            "past": "वह दिन बीत चुका है।",
            "too_far": "हम सिर्फ़ अगले 3 दिन तक की बुकिंग कर सकते हैं।",
            "slot_over": "आज उस समय के लिए अब देर हो चुकी है।",
        },
        "nearest": "सबसे पास का दिन {when} है।",
        "confirmHead": "कृपया जाँच लें:",
        "confirmTail": "क्या यह सही है? पुष्टि के लिए हाँ लिखें, या बताएँ क्या बदलना है।",
        "lineAddress": "पता: {address}",
        "linePrepaid": "भुगतान: नकद की जगह ऑनलाइन। आपको पेमेंट लिंक मिलेगा।",
        "lineWhen": "डिलीवरी: {when}",
        "badPincode": "{pincode} सही पिनकोड नहीं है। कृपया 6 अंकों का पिनकोड भेजें।",
        "notServiceable": (
            "माफ़ कीजिए, पिनकोड {pincode} पर हम डिलीवरी नहीं करते। कोई और पिनकोड या पता हो तो भेजें।"
        ),
        "askWhen": "किस दिन और किस समय डिलीवरी करें: सुबह, दोपहर या शाम?",
        "askDate": "किस दिन डिलीवरी करें? हम अगले 3 दिन में आ सकते हैं, रविवार छोड़कर।",
        "askAddress": "कृपया सही पता भेजें: घर का नंबर और गली, लैंडमार्क, और 6 अंकों का पिनकोड।",
        "askLine1": "कृपया घर या फ़्लैट का नंबर और गली भेजें।",
        "askLandmark": "आपके पते के पास लैंडमार्क क्या है?",
        "askPincode": "6 अंकों का पिनकोड क्या है?",
        "askKeepOrReturn": "क्या आपको यह ऑर्डर चाहिए? डिलीवरी के लिए हाँ लिखें, वापस भेजने के लिए नहीं लिखें।",
        "confirmReturn": (
            "ठीक है। क्या मैं डिलीवरी रद्द करके ऑर्डर वापस भेज दूँ? इसे बाद में बदला नहीं जा सकता। पुष्टि के "
            "लिए हाँ लिखें, या ऑर्डर चाहिए तो दिन बताएँ।"
        ),
        "addressSaved": "धन्यवाद, आपका पता अपडेट हो गया है।",
        "prepaidSaved": "आपका ऑर्डर ऑनलाइन भुगतान में बदल दिया गया है। आपको पेमेंट लिंक मिलेगा।",
        "returnBooked": "हो गया। डिलीवरी रद्द है और ऑर्डर विक्रेता को वापस जा रहा है। धन्यवाद।",
        "alreadyReturned": (
            "यह ऑर्डर पहले ही विक्रेता को वापस जा रहा है। कोई परेशानी हो तो बताएँ, मैं टीम को बता दूँगा।"
        ),
        "noPromise": (
            "मैं छूट, रिफंड या मुफ़्त डिलीवरी का वादा नहीं कर सकता। मैं डिलीवरी बुक कर सकता हूँ या ऑर्डर वापस "
            "भेज सकता हूँ।"
        ),
        "offTopic": "मैं सिर्फ़ इस डिलीवरी में मदद कर सकता हूँ।",
        "closePolitely": (
            "परेशानी के लिए माफ़ कीजिए। मैं आपका और समय नहीं लूँगा। इस ऑर्डर में मदद चाहिए हो तो यहाँ जवाब "
            "दें, हमारी टीम मदद करेगी।"
        ),
        "optedOut": "आपके लिए संदेश बंद कर दिए गए हैं। हम आपको दोबारा संदेश नहीं भेजेंगे।",
        "handoff": "मैं इसे हमारी टीम को दे रहा हूँ। कोई जल्द ही यहाँ आपकी मदद करेगा।",
        "changeToDesk": (
            "यह ऑर्डर प्रोसेस हो चुका है, इसलिए मैं इसे खुद नहीं बदल सकता। आपका अनुरोध टीम को दे दिया है।"
        ),
        "stillSaving": "धन्यवाद, मैंने नोट कर लिया है। सिस्टम अभी धीमा है। सेव होते ही यहाँ पुष्टि करूँगा।",
        "unclear": "माफ़ कीजिए, मैं समझ नहीं पाया।",
        "reminder": "आपकी डिलीवरी के बारे में एक रिमाइंडर।",
    },
    "ta": {
        "days": ["திங்கள்", "செவ்வாய்", "புதன்", "வியாழன்", "வெள்ளி", "சனி", "ஞாயிறு"],
        "months": [
            "ஜனவரி", "பிப்ரவரி", "மார்ச்", "ஏப்ரல்", "மே", "ஜூன்", "ஜூலை", "ஆகஸ்ட்", "செப்டம்பர்", "அக்டோபர்",
            "நவம்பர்", "டிசம்பர்",
        ],  # fmt: skip
        "slots": {
            "morning": "காலை",
            "afternoon": "மதியம்",
            "evening": "மாலை",
        },
        "hello": "வணக்கம் {name}, உங்கள் {brand} ஆர்டர் ({item}) பற்றி Dellivery-இலிருந்து இந்தச் செய்தி.",
        "stopHint": "செய்திகளை நிறுத்த STOP என அனுப்புங்கள்.",
        "opening": {
            "CUSTOMER_NOT_REACHABLE": (
                "டெலிவரி செய்ய முயன்றோம், ஆனால் உங்களைத் தொடர்பு கொள்ள முடியவில்லை. எந்த நாள், எந்த நேரம் "
                "வரலாம்: காலை, மதியம் அல்லது மாலை?"
            ),
            "ADDRESS_ISSUE": (
                "கூரியரால் உங்கள் முகவரியைக் கண்டுபிடிக்க முடியவில்லை. சரியான முகவரியை அனுப்புங்கள்: வீட்டு "
                "எண் மற்றும் தெரு, அருகிலுள்ள அடையாளம், 6 இலக்க பின்கோடு."
            ),
            "FUTURE_DELIVERY_REQUESTED": (
                "வேறு நாளில் டெலிவரி கேட்டிருந்தீர்கள். எந்த நாள், எந்த நேரம் வரலாம்: காலை, மதியம் அல்லது "
                "மாலை?"
            ),
            "CUSTOMER_REFUSED": (
                "ஆர்டர் ஏற்கப்படவில்லை என்று கூரியர் தெரிவித்துள்ளார். இந்த ஆர்டர் உங்களுக்கு வேண்டுமா? "
                "வேண்டும் என்றால் நாளும் நேரமும் சொல்லுங்கள். இல்லை என்றால் திருப்பி அனுப்பிவிடுவோம்."
            ),
            "COD_NOT_READY": (
                "₹{amount} ரொக்கம் தயாராக இல்லை. ஆன்லைனில் பணம் செலுத்த விரும்புகிறீர்களா? ரொக்கமாகத் தர "
                "விரும்பினால், மீண்டும் வர நாளும் நேரமும் சொல்லுங்கள்."
            ),
        },
        "askSlot": "{when} அன்று எந்த நேரம் வரலாம்: காலை, மதியம் அல்லது மாலை?",
        "booked": "முடிந்தது. உங்கள் டெலிவரி {when} பதிவு செய்யப்பட்டது. உங்கள் ஃபோனை அருகில் வைத்திருங்கள்.",
        "alreadyBooked": (
            "உங்கள் டெலிவரி {when} பதிவாகியுள்ளது. மாற்றம் வேண்டுமென்றால் சொல்லுங்கள், எங்கள் குழுவிடம் "
            "தெரிவிக்கிறேன்."
        ),
        "problem": {
            "sunday": "ஞாயிற்றுக்கிழமை டெலிவரி இல்லை.",
            "past": "அந்த நாள் கடந்துவிட்டது.",
            "too_far": "அடுத்த 3 நாட்களுக்குள் மட்டுமே பதிவு செய்ய முடியும்.",
            "slot_over": "இன்று அந்த நேரத்திற்கு இனி வர முடியாது.",
        },
        "nearest": "நாங்கள் வரக்கூடிய நெருங்கிய நாள் {when}.",
        "confirmHead": "சரிபார்க்கவும்:",
        "confirmTail": "இது சரியா? உறுதி செய்ய ஆம் என அனுப்புங்கள், அல்லது எதை மாற்ற வேண்டும் என்று சொல்லுங்கள்.",
        "lineAddress": "முகவரி: {address}",
        "linePrepaid": "பணம்: ரொக்கத்திற்குப் பதில் ஆன்லைன். உங்களுக்குப் பணம் செலுத்தும் லிங்க் வரும்.",
        "lineWhen": "டெலிவரி: {when}",
        "badPincode": "{pincode} சரியான பின்கோடு இல்லை. 6 இலக்க பின்கோடை அனுப்புங்கள்.",
        "notServiceable": (
            "மன்னிக்கவும், {pincode} பின்கோடுக்கு நாங்கள் டெலிவரி செய்வதில்லை. வேறு பின்கோடு அல்லது முகவரி "
            "இருந்தால் அனுப்புங்கள்."
        ),
        "askWhen": "எந்த நாள், எந்த நேரம் டெலிவரி செய்யலாம்: காலை, மதியம் அல்லது மாலை?",
        "askDate": "எந்த நாள் டெலிவரி செய்யலாம்? ஞாயிறு தவிர, அடுத்த 3 நாட்களுக்குள் வர முடியும்.",
        "askAddress": (
            "சரியான முகவரியை அனுப்புங்கள்: வீட்டு எண் மற்றும் தெரு, அருகிலுள்ள அடையாளம், 6 இலக்க பின்கோடு."
        ),
        "askLine1": "வீட்டு எண் அல்லது பிளாட் எண் மற்றும் தெருவை அனுப்புங்கள்.",
        "askLandmark": "உங்கள் முகவரிக்கு அருகில் உள்ள அடையாளம் என்ன?",
        "askPincode": "6 இலக்க பின்கோடு என்ன?",
        "askKeepOrReturn": (
            "இந்த ஆர்டர் உங்களுக்கு வேண்டுமா? டெலிவரிக்கு ஆம் என்றும், திருப்பி அனுப்ப இல்லை என்றும் "
            "அனுப்புங்கள்."
        ),
        "confirmReturn": (
            "சரி. டெலிவரியை ரத்து செய்து ஆர்டரைத் திருப்பி அனுப்பலாமா? இதைப் பிறகு மாற்ற முடியாது. உறுதி "
            "செய்ய ஆம் என அனுப்புங்கள், அல்லது ஆர்டர் வேண்டுமென்றால் நாளைச் சொல்லுங்கள்."
        ),
        "addressSaved": "நன்றி, உங்கள் முகவரி புதுப்பிக்கப்பட்டது.",
        "prepaidSaved": (
            "உங்கள் ஆர்டர் ஆன்லைன் கட்டணத்திற்கு மாற்றப்பட்டது. உங்களுக்குப் பணம் செலுத்தும் லிங்க் வரும்."
        ),
        "returnBooked": "முடிந்தது. டெலிவரி ரத்து செய்யப்பட்டது, ஆர்டர் விற்பனையாளருக்குத் திரும்புகிறது. நன்றி.",
        "alreadyReturned": (
            "இந்த ஆர்டர் ஏற்கனவே விற்பனையாளருக்குத் திரும்புகிறது. ஏதேனும் சிக்கல் என்றால் சொல்லுங்கள், "
            "எங்கள் குழுவிடம் தெரிவிக்கிறேன்."
        ),
        "noPromise": (
            "தள்ளுபடி, ரீஃபண்ட் அல்லது இலவச டெலிவரி எதையும் என்னால் உறுதியளிக்க முடியாது. டெலிவரியைப் பதிவு "
            "செய்யலாம் அல்லது ஆர்டரைத் திருப்பி அனுப்பலாம்."
        ),
        "offTopic": "இந்த டெலிவரி பற்றி மட்டுமே என்னால் உதவ முடியும்.",
        "closePolitely": (
            "சிரமத்திற்கு மன்னிக்கவும். உங்கள் நேரத்தை மேலும் எடுத்துக்கொள்ள மாட்டேன். இந்த ஆர்டருக்கு உதவி "
            "வேண்டுமென்றால் இங்கே பதில் அனுப்புங்கள், எங்கள் குழு உதவும்."
        ),
        "optedOut": "உங்களுக்கான செய்திகள் நிறுத்தப்பட்டன. இனி உங்களுக்குச் செய்தி அனுப்ப மாட்டோம்.",
        "handoff": "இதை எங்கள் குழுவிடம் ஒப்படைக்கிறேன். விரைவில் ஒருவர் இங்கே உங்களுக்கு உதவுவார்.",
        "changeToDesk": (
            "இந்த ஆர்டர் ஏற்கனவே செயலாக்கப்பட்டது, அதனால் என்னால் மாற்ற முடியாது. உங்கள் கோரிக்கையை எங்கள் "
            "குழுவிடம் தெரிவித்துள்ளேன்."
        ),
        "stillSaving": (
            "நன்றி, குறித்துக்கொண்டேன். எங்கள் சிஸ்டம் இப்போது மெதுவாக உள்ளது. சேமித்ததும் இங்கே உறுதி "
            "செய்கிறேன்."
        ),
        "unclear": "மன்னிக்கவும், எனக்குப் புரியவில்லை.",
        "reminder": "உங்கள் டெலிவரி பற்றிய ஒரு நினைவூட்டல்.",
    },
}
